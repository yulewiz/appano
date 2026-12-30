// Everything Appano knows lives in one SQLite file. This file is the only place that knows the tables. It talks to a
// tiny async interface, so the same code runs on Node and in the desktop app (src/desk).
import type { Capability, Metric, Product, Release, Review, Row, Trouble } from './types.ts';

export type Value = string | number | null;
export type Statement = [sql: string, ...v: Value[]];
/** `batch` is all or nothing, and nothing else gets in between. */
export interface Db { run(sql: string, ...v: Value[]): Promise<void>; all<T>(sql: string, ...v: Value[]): Promise<T[]>; batch(list: Statement[]): Promise<void> }

/** One entry per version of the file. Never edit an old entry, add a new one. */
const STEPS = [`
CREATE TABLE apps(id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE sources(id INTEGER PRIMARY KEY, connector TEXT NOT NULL, fields TEXT NOT NULL, added_at TEXT NOT NULL);
CREATE TABLE products(store TEXT, id TEXT, source_id INTEGER NOT NULL, app_id INTEGER NOT NULL, name TEXT NOT NULL, platform TEXT NOT NULL, bundle TEXT, PRIMARY KEY(store, id));
CREATE TABLE releases(store TEXT, product_id TEXT, platform TEXT, version TEXT, state TEXT NOT NULL, raw TEXT NOT NULL, created_at TEXT, rollout REAL, seen_at TEXT NOT NULL, PRIMARY KEY(store, product_id, platform, version));
CREATE TABLE release_steps(store TEXT, product_id TEXT, platform TEXT, version TEXT, state TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE reviews(store TEXT, product_id TEXT, id TEXT, rating INTEGER NOT NULL, title TEXT, body TEXT NOT NULL, author TEXT, place TEXT, version TEXT, at TEXT NOT NULL, reply TEXT, reply_at TEXT, seen_at TEXT NOT NULL, PRIMARY KEY(store, product_id, id));
CREATE TABLE metrics(store TEXT, product_id TEXT, day TEXT, name TEXT, dims TEXT, value REAL NOT NULL, complete INTEGER NOT NULL, PRIMARY KEY(store, product_id, day, name, dims));
CREATE TABLE syncs(store TEXT, product_id TEXT, capability TEXT, tried_at TEXT NOT NULL, ok_at TEXT, trouble TEXT, message TEXT, next_at TEXT NOT NULL, fails INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(store, product_id, capability));
`, `
CREATE TABLE icons(store TEXT, product_id TEXT, url TEXT, data TEXT, tried_at TEXT NOT NULL, PRIMARY KEY(store, product_id));
`, `
ALTER TABLE syncs ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE releases ADD COLUMN released_at TEXT;
ALTER TABLE releases ADD COLUMN released_by TEXT;
`, `
ALTER TABLE metrics ADD COLUMN seen_at TEXT;
UPDATE metrics SET seen_at = '';
ALTER TABLE reviews ADD COLUMN gone_at TEXT;
CREATE TABLE review_changes(store TEXT, product_id TEXT, id TEXT, at TEXT NOT NULL, rating INTEGER NOT NULL, title TEXT, body TEXT NOT NULL);
CREATE TABLE notes(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`, `
CREATE TABLE owners(store TEXT, product_id TEXT, source_id INTEGER, weak INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(store, product_id, source_id));
INSERT INTO owners(store, product_id, source_id) SELECT store, id, source_id FROM products;
INSERT OR IGNORE INTO owners(store, product_id, source_id) SELECT p.store, p.id, s.id FROM products p JOIN sources s ON s.connector = 'google-play' AND p.store = 'google-play' AND json_extract(s.fields, '$.packageName') = p.id;
ALTER TABLE products ADD COLUMN turn INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN asked TEXT;
ALTER TABLE syncs ADD COLUMN asked INTEGER NOT NULL DEFAULT 0;
INSERT OR REPLACE INTO notes SELECT 'source.last', coalesce(max(id), 0) FROM sources;
CREATE TABLE guard(ok INTEGER NOT NULL);
CREATE TABLE arrivals(store TEXT, product_id TEXT, day TEXT, name TEXT, at TEXT NOT NULL, value REAL NOT NULL);
INSERT INTO arrivals SELECT store, product_id, day, name, seen_at, sum(value) FROM metrics WHERE name LIKE 'installs.%' AND seen_at <> '' GROUP BY store, product_id, day, name, seen_at;
${['releases', 'release_steps', 'reviews', 'review_changes', 'metrics', 'syncs', 'icons'].map((t) => `DELETE FROM ${t} WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.store = ${t}.store AND p.id = ${t}.product_id);`).join('\n')}
`];

export async function migrate(db: Db): Promise<void> {
  const [{ user_version: v }] = await db.all<{ user_version: number }>('PRAGMA user_version');
  for (let i = v; i < STEPS.length; i++) await db.batch([...STEPS[i].split(';').filter((s) => s.trim()).map((s): Statement => [s]), [`PRAGMA user_version = ${i + 1}`]]);
}

export interface AppRow { id: number; name: string }
export interface SourceRow { id: number; connector: string; fields: Record<string, string>; addedAt: string }
/** `asked`: the oldest day the store was asked for. `turn` goes up whenever another connection, or the same one with another key, reads this app from now on. */
export interface ProductRow extends Product { sourceId: number; appId: number; turn?: number; asked?: string | null }
/** `releasedBy`: the store's own page said it, or the user typed it. */
export interface ReleaseRow extends Release { seenAt: string; releasedAt?: string | null; releasedBy?: 'store' | 'user' | null }
export interface StepRow { store: string; productId: string; platform: string; version: string; state: Release['state']; at: string }
/** The words and stars a review had until `at`. */
export interface ChangeRow { store: string; productId: string; id: string; at: string; rating: number; title: string | null; body: string }
export interface SyncRow { store: string; productId: string; capability: Capability; triedAt: string; okAt: string | null; trouble: Trouble | null; message: string | null; nextAt: string; fails: number; revision: number;
  /** 1: the store itself said how long to wait. */
  asked?: number }

export const listSources = async (db: Db): Promise<SourceRow[]> =>
  (await db.all<any>('SELECT * FROM sources ORDER BY id')).map((s) => ({ id: s.id, connector: s.connector, fields: JSON.parse(s.fields), addedAt: s.added_at }));
export const listProducts = (db: Db): Promise<ProductRow[]> =>
  db.all('SELECT store, id, source_id sourceId, app_id appId, name, platform, bundle, turn, asked FROM products ORDER BY app_id, platform DESC');
export const listSyncs = (db: Db): Promise<SyncRow[]> =>
  db.all('SELECT store, product_id productId, capability, tried_at triedAt, ok_at okAt, trouble, message, next_at nextAt, fails, revision, asked FROM syncs');

/** `fields` must not contain a secret: the caller keeps those in the keychain. */
export async function addSource(db: Db, connector: string, fields: Record<string, string>, now: Date): Promise<number> {
  // A number is never used again: an answer that is still on its way to a removed connection must not reach the next one.
  const id = Math.max(Number(await note(db, 'source.last') ?? 0), (await db.all<{ id: number | null }>('SELECT max(id) id FROM sources'))[0].id ?? 0) + 1;
  await db.batch([['INSERT INTO sources(id, connector, fields, added_at) VALUES(?, ?, ?, ?)', id, connector, JSON.stringify(fields), now.toISOString()], ['INSERT OR REPLACE INTO notes VALUES(?, ?)', 'source.last', String(id)]]);
  return id;
}

const KEPT = ['releases', 'release_steps', 'reviews', 'review_changes', 'metrics', 'arrivals', 'syncs', 'icons'];
/** The other connections that see an app, the best one first: newer before older, and one that works before one that does not. */
async function others(db: Db, p: { store: string; id: string }, not: number): Promise<{ id: number; works: boolean }[]> {
  const out = [];
  for (const { id, weak } of await db.all<{ id: number; weak: number }>('SELECT source_id id, weak FROM owners WHERE store = ? AND product_id = ? AND source_id <> ? AND source_id IN (SELECT id FROM sources) ORDER BY source_id DESC', p.store, p.id, not)) out.push({ id, works: !weak && !(await sourceNote(db, id)).trouble });
  return out.sort((x, y) => Number(y.works) - Number(x.works));
}
/** Another connection reads this app from now on. It starts without the trouble of the one before. */
const goOn = (p: { store: string; id: string }, from: number, to: number): Statement[] => [
  ["UPDATE syncs SET next_at = '', trouble = NULL, message = NULL, fails = 0, asked = 0 WHERE store = ? AND product_id = ? AND EXISTS (SELECT 1 FROM products WHERE store = ? AND id = ? AND source_id = ?)", p.store, p.id, p.store, p.id, from],
  ['UPDATE products SET source_id = ?, turn = turn + 1 WHERE store = ? AND id = ? AND source_id = ?', to, p.store, p.id, from]];

/** An app that another connection also sees goes on with that one, together with its history. */
export async function removeSource(db: Db, id: number): Promise<void> {
  const out: Statement[] = [], next = "(SELECT max(o.source_id) FROM owners o JOIN sources s ON s.id = o.source_id WHERE o.store = products.store AND o.product_id = products.id AND o.source_id <> products.source_id)";
  for (const p of (await listProducts(db)).filter((x) => x.sourceId === id)) { const [best] = await others(db, p, id); if (best) out.push(...goOn(p, id, best.id)); }
  // Another connection may have found the app this very moment, so that is looked at once more where nothing can come in between.
  await db.batch([...out, [`UPDATE products SET source_id = ${next}, turn = turn + 1 WHERE source_id = ? AND ${next} IS NOT NULL`, id],
    ...KEPT.map((t): Statement => [`DELETE FROM ${t} WHERE (store, product_id) IN (SELECT store, id FROM products WHERE source_id = ?)`, id]),
    ['DELETE FROM notes WHERE key = ?', `source.${id}`], ['DELETE FROM owners WHERE source_id = ?', id], ['DELETE FROM products WHERE source_id = ?', id], ['DELETE FROM sources WHERE id = ?', id], ['DELETE FROM apps WHERE id NOT IN (SELECT app_id FROM products)']]);
}

/** The same database, but nothing is written any more once the check fails: the user may have removed a connection while the
 * store was answering, and then nobody wants the answer. */
const held = (db: Db, ...check: Statement): Db => { const batch = (list: Statement[]): Promise<void> => db.batch([check, ['DELETE FROM guard'], ...list]); return { all: (sql, ...v) => db.all(sql, ...v), batch, run: (...line) => batch([line]) }; };
export const ofSource = (db: Db, id: number): Db => held(db, 'INSERT INTO guard VALUES((SELECT 1 FROM sources WHERE id = ?))', id);
export const ofApp = (db: Db, id: number, p: { store: string; id: string; turn?: number }): Db => held(db, 'INSERT INTO guard VALUES((SELECT 1 FROM products WHERE store = ? AND id = ? AND source_id = ? AND turn = coalesce(?, turn)))', p.store, p.id, id, p.turn ?? null);
/** Was it that check that said no? */
export const stopped = (e: unknown): boolean => /guard\.ok/.test(String((e as Error)?.message ?? e));

/** What Appano knows about a connection itself, not about one of its apps: when it last gave its list, and what is wrong. */
export interface SourceNote { seen?: string; trouble?: Trouble; message?: string; fails?: number; next?: string; asked?: boolean }
export const sourceNote = async (db: Db, id: number): Promise<SourceNote> => JSON.parse(await note(db, `source.${id}`) ?? '{}') as SourceNote;
export const setSourceNote = (db: Db, id: number, x: SourceNote): Promise<void> => db.run('INSERT OR REPLACE INTO notes VALUES(?, ?)', `source.${id}`, JSON.stringify(x));

/** This connection does not get these apps any more. One that still does reads them from now on. */
export async function passOn(db: Db, id: number, which: { store: string; id: string }[]): Promise<void> {
  for (const p of which) { const next = (await others(db, p, id)).find((x) => x.works); if (next) await db.batch(goOn(p, id, next.id)); }
}
/** This connection sees the app but may not read all of it. Another one that works takes it over and keeps it. */
export async function giveUp(db: Db, id: number, p: { store: string; id: string }): Promise<boolean> {
  const next = (await others(db, p, id)).find((x) => x.works); if (!next) return false;
  await db.batch([['UPDATE owners SET weak = 1 WHERE store = ? AND product_id = ? AND source_id = ?', p.store, p.id, id], ...goOn(p, id, next.id)]); return true;
}
/** The list a connection gave is complete: what is not in it, it does not see any more. */
export async function saveProducts(db: Db, id: number, seen: Product[]): Promise<void> {
  for (const p of seen) await saveProduct(db, id, p);
  const gone = (await db.all<{ store: string; id: string }>('SELECT store, product_id id FROM owners WHERE source_id = ?', id)).filter((o) => !seen.some((p) => p.store === o.store && p.id === o.id));
  await passOn(db, id, gone);
  for (const p of gone) await db.run('DELETE FROM owners WHERE store = ? AND product_id = ? AND source_id = ? AND NOT EXISTS (SELECT 1 FROM products x WHERE x.store = owners.store AND x.id = owners.product_id AND x.source_id = owners.source_id)', p.store, p.id, id);
}

/** The same app in two stores is one app on the board: same bundle or package name, otherwise a new one. The user can move it. */
export async function saveProduct(db: Db, sourceId: number, p: Product): Promise<void> {
  const all = await listProducts(db), old = all.find((x) => x.store === p.store && x.id === p.id), seen: Statement = ['INSERT OR IGNORE INTO owners(store, product_id, source_id) VALUES(?, ?, ?)', p.store, p.id, sourceId];
  // Two connections see the same app: the newer one reads it, always the same one.
  if (old) {
    const [{ weak }] = [...await db.all<{ weak: number }>('SELECT weak FROM owners WHERE store = ? AND product_id = ? AND source_id = ?', p.store, p.id, sourceId), { weak: 0 }];
    return db.batch([seen, ['UPDATE products SET name = ?, platform = ?, bundle = ? WHERE store = ? AND id = ?', p.name, p.platform, p.bundle ?? null, p.store, p.id], ...(sourceId > old.sourceId && !weak ? goOn(p, old.sourceId, sourceId) : [])]);
  }
  const twin = p.bundle ? all.find((x) => x.bundle === p.bundle) : undefined, add = (app: string, ...v: Value[]): Statement => [`INSERT OR IGNORE INTO products(store, id, source_id, app_id, name, platform, bundle) VALUES(?, ?, ?, ${app}, ?, ?, ?)`, p.store, p.id, sourceId, ...v, p.name, p.platform, p.bundle ?? null];
  if (!twin) return db.batch([seen, ['INSERT INTO apps(name) VALUES(?)', p.name], add('(SELECT max(id) FROM apps)'), ALONE]);
  // A store that only knows the package name came first.
  return db.batch([seen, ...(twin.name === twin.id && p.name !== p.id ? [['UPDATE apps SET name = ? WHERE id = ?', p.name, twin.appId] as Statement] : []), add('?', twin.appId)]);
}
/** An app without a store page left. */
const ALONE: Statement = ['DELETE FROM apps WHERE id NOT IN (SELECT app_id FROM products)'];

/** The day a version came out, in the words of the store page or of the user. What the user typed is never overwritten. */
export async function saveReleased(db: Db, by: 'store' | 'user', store: string, productId: string, version: string | null, at: string | null, platform?: string): Promise<void> {
  // A page that does not name the version can only mean the one that is out. With two of them nobody knows which.
  if (version === null) { const out = await db.all<{ version: string }>("SELECT version FROM releases WHERE store = ? AND product_id = ? AND state IN ('live', 'rolling_out', 'halted')", store, productId); if (out.length !== 1) return; version = out[0].version; }
  await db.run(`UPDATE releases SET released_at = ?, released_by = ? WHERE store = ? AND product_id = ? AND version = ?${platform ? ' AND platform = ?' : ''}${by === 'store' ? " AND released_by IS NOT 'user'" : ''}`, at, at && by, store, productId, version, ...(platform ? [platform] : []));
}

export const moveProduct = (db: Db, store: string, id: string, appId: number | null): Promise<void> => db.batch([
  ...(appId === null ? [['INSERT INTO apps(name) SELECT name FROM products WHERE store = ? AND id = ?', store, id] as Statement] : []),
  [`UPDATE products SET app_id = ${appId === null ? '(SELECT max(id) FROM apps)' : '?'} WHERE store = ? AND id = ?`, ...(appId === null ? [] : [appId]), store, id], ALONE,
]);

/** A version that never came out and that the store no longer lists was renamed or thrown away. One that did come out stays as
 * history, but it is no longer the one people get. */
export async function dropGone(db: Db, store: string, productId: string, rows: Row[]): Promise<void> {
  const listed = new Set(rows.flatMap((r) => (r.type === 'release' ? [`${r.platform}\n${r.version}`] : [])));
  const OUT = ['live', 'rolling_out', 'halted'], newer = new Set(rows.flatMap((r) => (r.type === 'release' && OUT.includes(r.state) ? [r.platform] : [])));
  for (const x of await db.all<any>("SELECT platform, version, state FROM releases WHERE store = ? AND product_id = ? AND state <> 'replaced'", store, productId)) {
    if (listed.has(`${x.platform}\n${x.version}`)) continue;
    const which = [store, productId, x.platform, x.version];
    if (!OUT.includes(x.state)) await db.run('DELETE FROM releases WHERE store = ? AND product_id = ? AND platform = ? AND version = ?', ...which);
    else if (newer.has(x.platform)) await db.run("UPDATE releases SET state = 'replaced', rollout = NULL WHERE store = ? AND product_id = ? AND platform = ? AND version = ?", ...which);
  }
}

/** Saves what a connector brought, all of it or nothing. Versions a store no longer lists stay: they are history.
 * `whole`: the rows are every review the store has, so one that is missing was taken down by its writer.
 * `reports`: the numbers are everything the store says about their days.
 * `old`: days until this one are history that is only read now. They are no news. */
export async function saveRows(db: Db, rows: Row[], now: Date, whole?: { store: string; id: string }, reports = false, old_ = ''): Promise<void> {
  if (!rows.length && !whole) return;
  const at = now.toISOString(), id = (...x: string[]) => x.join('\n'), out: Statement[] = [], state = new Map<string, string>();
  if (rows.some((r) => r.type === 'release')) for (const r of await db.all<any>('SELECT store, product_id, platform, version, state FROM releases')) state.set(id(r.store, r.product_id, r.platform, r.version), r.state);
  const old = new Map<string, any>(whole || rows.some((r) => r.type === 'review') ? (await db.all<any>('SELECT store, product_id, id, rating, title, body, author, place, gone_at FROM reviews')).map((r) => [id(r.store, r.product_id, r.id), r]) : []);
  const now_ = new Set(rows.flatMap((r) => (r.type === 'review' ? [id(r.store, r.productId, r.id)] : []))), lost = whole ? [...old].filter(([k, r]) => r.store === whole.store && r.product_id === whole.id && !r.gone_at && !now_.has(k)).map(([, r]) => r) : [], taken = new Set<any>();
  // A report says everything about its day. A line that is not in the corrected one any more was wrong, and numbers that only
  // moved from one country to another are not new: only what a day grew by has arrived.
  const days = new Map<string, Metric[]>(), when = new Map<Metric, string>(), told = new Map<string, any[]>(), skip = new Set<Row>(), pages = new Map<string, Statement>();
  for (const r of rows) if (r.type === 'metric') { const k = id(r.store, r.productId, r.day); days.set(k, [...(days.get(k) ?? []), r]); }
  for (const [k, list] of days) {
    const [store, product, day] = k.split('\n'), page = id(store, product), keys = new Set(list.map((m) => id(m.name, dims(m)))), all = (x: { value: number }[]) => x.reduce((a, y) => a + y.value, 0);
    if (!told.has(page)) { const span = [...days.keys()].filter((x) => x.startsWith(`${page}\n`)).map((x) => x.split('\n')[2]).sort(); told.set(page, await db.all('SELECT day, name, dims, value, seen_at FROM metrics WHERE store = ? AND product_id = ? AND day BETWEEN ? AND ?', store, product, span[0], span.at(-1)!)); const now_ = (sign: string): Statement => [`INSERT INTO arrivals SELECT store, product_id, day, name, '~', ${sign}sum(value) FROM metrics WHERE store = ? AND product_id = ? AND day BETWEEN ? AND ? AND name LIKE 'installs.%' GROUP BY day, name`, store, product, span[0], span.at(-1)!]; out.unshift(now_('-')); pages.set(page, now_('')); }
    const had = told.get(page)!.filter((x) => x.day === day);
    // The store has no report for a day we have numbers of: that is no report, not a day with zero.
    if (reports && had.length && list.every((m) => !m.complete)) { for (const m of list) skip.add(m); continue; }
    const left = had.filter((x) => !keys.has(id(x.name, x.dims)));
    if (reports) for (const x of left) if (/^(installs|version)\./.test(x.name)) out.push(['DELETE FROM metrics WHERE store = ? AND product_id = ? AND day = ? AND name = ? AND dims = ?', store, product, day, x.name, x.dims]);
    for (const name of new Set(list.map((m) => m.name))) {
      const mine = list.filter((m) => m.name === name), before = had.filter((x) => x.name === name), more = all(mine) + (reports ? 0 : all(left.filter((x) => x.name === name))) - all(before);
      if (before.length && more <= 0) for (const m of mine) when.set(m, before.map((x) => x.seen_at ?? '').sort()[0]);
    }
  }
  for (const r of rows) {
    if (skip.has(r)) continue;
    if (r.type === 'review') {
      // The same review again, or the same writer's review under a new number.
      const was = old.get(id(r.store, r.productId, r.id)) ?? (r.author ? lost.find((x) => !taken.has(x) && x.author === r.author && x.place === (r.place ?? null)) : undefined); if (was) taken.add(was);
      if (was && (was.rating !== r.rating || was.body !== r.body || (was.title ?? '') !== (r.title ?? ''))) out.push(['INSERT INTO review_changes VALUES(?, ?, ?, ?, ?, ?, ?)', r.store, r.productId, r.id, at, was.rating, was.title, was.body]);
    }
    if (r.type !== 'release') { out.push(r.type === 'review' ? review(r, at) : metric(r, when.get(r) ?? (r.day <= old_ ? '' : at))); continue; }
    const key = [r.store, r.productId, r.platform, r.version], before = state.get(id(...key));
    out.push([`INSERT INTO releases(store, product_id, platform, version, state, raw, created_at, rollout, seen_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET state = excluded.state, raw = excluded.raw, created_at = coalesce(excluded.created_at, created_at), rollout = excluded.rollout`, ...key, r.state, r.raw, r.createdAt ?? null, r.rollout ?? null, at]);
    // Only a change we saw ourselves has a time. The state on the first visit may be months old.
    if (before && before !== r.state) out.push(['INSERT INTO release_steps VALUES(?, ?, ?, ?, ?, ?)', ...key, r.state, at]);
    state.set(id(...key), r.state);
  }
  for (const x of lost) out.push(['UPDATE reviews SET gone_at = coalesce(gone_at, ?) WHERE store = ? AND product_id = ? AND id = ?', at, x.store, x.product_id, x.id]);
  if (pages.size) out.push(...pages.values(), ["INSERT INTO arrivals SELECT store, product_id, day, name, ?, sum(value) FROM arrivals WHERE at = '~' AND day > ? GROUP BY store, product_id, day, name HAVING sum(value) <> 0", at, old_], ["DELETE FROM arrivals WHERE at = '~'"]);
  if (out.length) await db.batch(out);
}

const review = (r: Review, at: string): Statement => [`INSERT INTO reviews(store, product_id, id, rating, title, body, author, place, version, at, reply, reply_at, seen_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT DO UPDATE SET rating = excluded.rating, title = excluded.title, body = excluded.body, author = coalesce(excluded.author, author), place = coalesce(excluded.place, place), version = coalesce(excluded.version, version), at = excluded.at, reply = excluded.reply, reply_at = excluded.reply_at, gone_at = NULL`,
  r.store, r.productId, r.id, r.rating, r.title ?? null, r.body, r.author ?? null, r.place ?? null, r.version ?? null, r.at, r.reply?.body ?? null, r.reply?.at ?? null, at];

/** `seen_at` is the moment the number came to this computer, not the day it is about. */
const dims = (m: Metric): string => JSON.stringify(Object.fromEntries(Object.entries(m.dims ?? {}).sort()));
const metric = (m: Metric, at: string): Statement => ['INSERT INTO metrics(store, product_id, day, name, dims, value, complete, seen_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value, complete = excluded.complete',
  m.store, m.productId, m.day, m.name, dims(m), m.value, m.complete ? 1 : 0, at];

export const note = async (db: Db, key: string): Promise<string | null> => (await db.all<{ value: string }>('SELECT value FROM notes WHERE key = ?', key))[0]?.value ?? null;

const PAUSE = 30 * 60_000;
/** The clock of this device was ahead and has been put right. What was written then says it happened in days to come: it would
 * look new again and again, and the next read would wait for that day. */
export async function mend(db: Db, now: Date): Promise<void> {
  const far = new Date(now.getTime() + 5 * 60_000).toISOString(), at = now.toISOString(), [{ last }] = await db.all<{ last: string | null }>("SELECT max(at) last FROM (SELECT max(tried_at) at FROM syncs UNION ALL SELECT value FROM notes WHERE key = 'look.last')");
  if (!last || last <= far) return;
  const TIMES = [['metrics', 'seen_at'], ['arrivals', 'at'], ['reviews', 'seen_at'], ['reviews', 'gone_at'], ['review_changes', 'at'], ['release_steps', 'at'], ['releases', 'seen_at'], ['icons', 'tried_at']];
  await db.batch([...TIMES.map(([t, c]): Statement => [`UPDATE ${t} SET ${c} = ? WHERE ${c} > ?`, at, far]), ...['metrics', 'arrivals'].map((t): Statement => [`DELETE FROM ${t} WHERE day > ?`, at.slice(0, 10)]),
    ["UPDATE syncs SET next_at = '', tried_at = min(tried_at, ?), ok_at = CASE WHEN ok_at > ? THEN NULL ELSE ok_at END WHERE tried_at > ?", at, far, far],
    ["DELETE FROM notes WHERE (key LIKE 'look.%' AND value > ?) OR key LIKE 'source._%' AND key <> 'source.last'", far]]);
}

/** The user is looking now. A look after half an hour away starts a new visit, and what came since the last one is news. */
export async function look(db: Db, now: Date): Promise<string | null> {
  await mend(db, now);
  const last = await note(db, 'look.last'), from = last && now.getTime() - Date.parse(last) > PAUSE ? last : await note(db, 'look.from');
  await db.batch([['INSERT OR REPLACE INTO notes VALUES(?, ?)', 'look.last', now.toISOString()], from ? ['INSERT OR REPLACE INTO notes VALUES(?, ?)', 'look.from', from] : ["DELETE FROM notes WHERE key = 'look.from'"]]);
  return from;
}
