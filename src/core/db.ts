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
`];

export async function migrate(db: Db): Promise<void> {
  const [{ user_version: v }] = await db.all<{ user_version: number }>('PRAGMA user_version');
  for (let i = v; i < STEPS.length; i++) await db.batch([...STEPS[i].split(';').filter((s) => s.trim()).map((s): Statement => [s]), [`PRAGMA user_version = ${i + 1}`]]);
}

export interface AppRow { id: number; name: string }
export interface SourceRow { id: number; connector: string; fields: Record<string, string>; addedAt: string }
export interface ProductRow extends Product { sourceId: number; appId: number }
/** `releasedBy`: the store's own page said it, or the user typed it. */
export interface ReleaseRow extends Release { seenAt: string; releasedAt?: string | null; releasedBy?: 'store' | 'user' | null }
export interface StepRow { store: string; productId: string; platform: string; version: string; state: Release['state']; at: string }
/** The words and stars a review had until `at`. */
export interface ChangeRow { store: string; productId: string; id: string; at: string; rating: number; title: string | null; body: string }
export interface SyncRow { store: string; productId: string; capability: Capability; triedAt: string; okAt: string | null; trouble: Trouble | null; message: string | null; nextAt: string; fails: number; revision: number }

export const listSources = async (db: Db): Promise<SourceRow[]> =>
  (await db.all<any>('SELECT * FROM sources ORDER BY id')).map((s) => ({ id: s.id, connector: s.connector, fields: JSON.parse(s.fields), addedAt: s.added_at }));
export const listProducts = (db: Db): Promise<ProductRow[]> =>
  db.all('SELECT store, id, source_id sourceId, app_id appId, name, platform, bundle FROM products ORDER BY app_id, platform DESC');
export const listSyncs = (db: Db): Promise<SyncRow[]> =>
  db.all('SELECT store, product_id productId, capability, tried_at triedAt, ok_at okAt, trouble, message, next_at nextAt, fails, revision FROM syncs');

/** `fields` must not contain a secret: the caller keeps those in the keychain. */
export async function addSource(db: Db, connector: string, fields: Record<string, string>, now: Date): Promise<number> {
  await db.run('INSERT INTO sources(connector, fields, added_at) VALUES(?, ?, ?)', connector, JSON.stringify(fields), now.toISOString());
  return (await db.all<{ id: number }>('SELECT max(id) id FROM sources'))[0].id;
}

export async function removeSource(db: Db, id: number): Promise<void> {
  const own = (await listProducts(db)).filter((x) => x.sourceId === id), out: Statement[] = [];
  for (const p of own) for (const t of ['releases', 'release_steps', 'reviews', 'review_changes', 'metrics', 'syncs', 'icons']) out.push([`DELETE FROM ${t} WHERE store = ? AND product_id = ?`, p.store, p.id]);
  await db.batch([...out, ['DELETE FROM products WHERE source_id = ?', id], ['DELETE FROM sources WHERE id = ?', id], ['DELETE FROM apps WHERE id NOT IN (SELECT app_id FROM products)']]);
}

/** The same app in two stores is one app on the board: same bundle or package name, otherwise a new one. The user can move it. */
export async function saveProduct(db: Db, sourceId: number, p: Product): Promise<void> {
  const all = await listProducts(db), old = all.find((x) => x.store === p.store && x.id === p.id);
  if (old) { await db.run('UPDATE products SET name = ?, platform = ?, bundle = ?, source_id = ? WHERE store = ? AND id = ?', p.name, p.platform, p.bundle ?? null, sourceId, p.store, p.id); return; }
  const twin = p.bundle ? all.find((x) => x.bundle === p.bundle) : undefined;
  let app = twin?.appId;
  if (app === undefined) {
    await db.run('INSERT INTO apps(name) VALUES(?)', p.name);
    app = (await db.all<{ id: number }>('SELECT max(id) id FROM apps'))[0].id;
  } else if (twin!.name === twin!.id && p.name !== p.id) await db.run('UPDATE apps SET name = ? WHERE id = ?', p.name, app); // a store that only knows the package name came first
  await db.run('INSERT INTO products(store, id, source_id, app_id, name, platform, bundle) VALUES(?, ?, ?, ?, ?, ?, ?)', p.store, p.id, sourceId, app, p.name, p.platform, p.bundle ?? null);
}

/** The day a version came out, in the words of the store page or of the user. What the user typed is never overwritten. */
export async function saveReleased(db: Db, by: 'store' | 'user', store: string, productId: string, version: string | null, at: string | null): Promise<void> {
  const which = version === null ? "state IN ('live', 'rolling_out', 'halted')" : 'version = ?', own = by === 'store' ? " AND released_by IS NOT 'user'" : '';
  await db.run(`UPDATE releases SET released_at = ?, released_by = ? WHERE store = ? AND product_id = ? AND ${which}${own}`, at, at && by, store, productId, ...(version === null ? [] : [version]));
}

export async function moveProduct(db: Db, store: string, id: string, appId: number | null): Promise<void> {
  if (appId === null) {
    await db.run('INSERT INTO apps(name) SELECT name FROM products WHERE store = ? AND id = ?', store, id);
    appId = (await db.all<{ id: number }>('SELECT max(id) id FROM apps'))[0].id;
  }
  await db.run('UPDATE products SET app_id = ? WHERE store = ? AND id = ?', appId, store, id);
  await db.run('DELETE FROM apps WHERE id NOT IN (SELECT app_id FROM products)');
}

/** A version that never came out and that the store no longer lists was renamed or thrown away. One that did come out stays: it is history. */
export async function dropGone(db: Db, store: string, productId: string, rows: Row[]): Promise<void> {
  const listed = new Set(rows.flatMap((r) => (r.type === 'release' ? [`${r.platform}\n${r.version}`] : [])));
  for (const x of await db.all<any>("SELECT platform, version FROM releases WHERE store = ? AND product_id = ? AND state IN ('preparing', 'submitted', 'in_review', 'rejected', 'approved')", store, productId))
    if (!listed.has(`${x.platform}\n${x.version}`)) await db.run('DELETE FROM releases WHERE store = ? AND product_id = ? AND platform = ? AND version = ?', store, productId, x.platform, x.version);
}

/** Saves what a connector brought, all of it or nothing. Versions a store no longer lists stay: they are history.
 * `whole`: the rows are every review the store has, so one that is missing was taken down by its writer. */
export async function saveRows(db: Db, rows: Row[], now: Date, whole?: { store: string; id: string }): Promise<void> {
  if (!rows.length) return;
  const at = now.toISOString(), id = (...x: string[]) => x.join('\n'), out: Statement[] = [], state = new Map<string, string>();
  if (rows.some((r) => r.type === 'release')) for (const r of await db.all<any>('SELECT store, product_id, platform, version, state FROM releases')) state.set(id(r.store, r.product_id, r.platform, r.version), r.state);
  const old = new Map<string, any>(rows.some((r) => r.type === 'review') ? (await db.all<any>('SELECT store, product_id, id, rating, title, body, author, place FROM reviews')).map((r) => [id(r.store, r.product_id, r.id), r]) : []);
  const now_ = new Set(rows.flatMap((r) => (r.type === 'review' ? [id(r.store, r.productId, r.id)] : []))), lost = whole ? [...old].filter(([k, r]) => r.store === whole.store && r.product_id === whole.id && !now_.has(k)).map(([, r]) => r) : [];
  for (const r of rows) {
    if (r.type === 'review') {
      // The same review again, or the same writer's review under a new number.
      const was = old.get(id(r.store, r.productId, r.id)) ?? (r.author ? lost.find((x) => x.author === r.author && x.place === (r.place ?? null)) : undefined);
      if (was && (was.rating !== r.rating || was.body !== r.body || (was.title ?? '') !== (r.title ?? ''))) out.push(['INSERT INTO review_changes VALUES(?, ?, ?, ?, ?, ?, ?)', r.store, r.productId, r.id, at, was.rating, was.title, was.body]);
    }
    if (r.type !== 'release') { out.push(r.type === 'review' ? review(r, at) : metric(r, at)); continue; }
    const key = [r.store, r.productId, r.platform, r.version], before = state.get(id(...key));
    out.push([`INSERT INTO releases(store, product_id, platform, version, state, raw, created_at, rollout, seen_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET state = excluded.state, raw = excluded.raw, created_at = coalesce(excluded.created_at, created_at), rollout = excluded.rollout`, ...key, r.state, r.raw, r.createdAt ?? null, r.rollout ?? null, at]);
    // Only a change we saw ourselves has a time. The state on the first visit may be months old.
    if (before && before !== r.state) out.push(['INSERT INTO release_steps VALUES(?, ?, ?, ?, ?, ?)', ...key, r.state, at]);
    state.set(id(...key), r.state);
  }
  for (const x of lost) out.push(['UPDATE reviews SET gone_at = coalesce(gone_at, ?) WHERE store = ? AND product_id = ? AND id = ?', at, x.store, x.product_id, x.id]);
  await db.batch(out);
}

const review = (r: Review, at: string): Statement => [`INSERT INTO reviews(store, product_id, id, rating, title, body, author, place, version, at, reply, reply_at, seen_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT DO UPDATE SET rating = excluded.rating, title = excluded.title, body = excluded.body, author = coalesce(excluded.author, author), place = coalesce(excluded.place, place), version = coalesce(excluded.version, version), at = excluded.at, reply = excluded.reply, reply_at = excluded.reply_at, gone_at = NULL`,
  r.store, r.productId, r.id, r.rating, r.title ?? null, r.body, r.author ?? null, r.place ?? null, r.version ?? null, r.at, r.reply?.body ?? null, r.reply?.at ?? null, at];

/** `seen_at` is the moment the number came to this computer, not the day it is about. */
const metric = (m: Metric, at: string): Statement => ['INSERT INTO metrics(store, product_id, day, name, dims, value, complete, seen_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value, complete = excluded.complete',
  m.store, m.productId, m.day, m.name, JSON.stringify(Object.fromEntries(Object.entries(m.dims ?? {}).sort())), m.value, m.complete ? 1 : 0, at];

export const note = async (db: Db, key: string): Promise<string | null> => (await db.all<{ value: string }>('SELECT value FROM notes WHERE key = ?', key))[0]?.value ?? null;

const PAUSE = 30 * 60_000;
/** The user is looking now. A look after half an hour away starts a new visit, and what came since the last one is news. */
export async function look(db: Db, now: Date): Promise<string | null> {
  const last = await note(db, 'look.last'), from = last && now.getTime() - Date.parse(last) > PAUSE ? last : await note(db, 'look.from');
  await db.batch([['INSERT OR REPLACE INTO notes VALUES(?, ?)', 'look.last', now.toISOString()], ...(from ? [['INSERT OR REPLACE INTO notes VALUES(?, ?)', 'look.from', from] as Statement] : [])]);
  return from;
}
