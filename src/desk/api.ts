// What the window may ask for. The same questions work in the desktop app and over the local server: only the desk below
// them differs. Web standards only.
import { CONNECTORS } from '../connectors/index.ts';
import { addSource, listProducts, look, note, listSources, listSyncs, ofSource, removeSource, saveProducts, saveReleased, setSourceNote, sourceNote, type Db, type SourceRow } from '../core/db.ts';
import { sync, type Live } from '../core/sync.ts';
import { ConnectorError, type Connector, type Context, type Trouble } from '../core/types.ts';
import { fields as open } from '../host/context.ts';
import { DOWNLOAD, type Board } from '../core/views.ts';

/** The database, and the only way to a store. Secrets go in through `attempt` and never come back out. */
export interface Desk {
  db: Db;
  /** Made up apps: nothing is asked from a store. */
  demo?: boolean;
  saved(s: SourceRow, c: Connector): Promise<Context>;
  /** A connection that is being tried. `keep` puts its secrets in the keychain. */
  attempt(c: Connector, values: Record<string, string>): Promise<{ ctx: Context; keep(id: number): Promise<void> }>;
  forget(id: number, c: Connector): Promise<void>;
  /** Locks every connection into a file for the phone and gives back its code. Only on a Mac. */
  handOver?(list: SourceRow[]): Promise<string>;
  /** Opens AirDrop with that file. */
  handSend?(): Promise<void>;
  /** Shows that file in the Finder, for a phone AirDrop does not reach. */
  handShow?(): Promise<void>;
  /** Opens such a file: every connection in it can be tried and kept like a typed one. */
  handIn?(code: string, file?: string): Promise<{ connector: Connector; fields: Record<string, string>; ctx: Context; keep(id: number): Promise<void> }[]>;
  /** That file is not needed any more. */
  handDone?(): Promise<void>;
}
export type Ask = (path: string, body?: any) => Promise<any>;

export function api(desk: Desk, now = () => new Date()): Ask {
  // One change at a time: two loops at once would ask the stores twice.
  let last: Promise<unknown> = Promise.resolve();
  const turn = <T>(f: () => Promise<T>): Promise<T> => { const mine = last.then(f); last = mine.catch(() => undefined); return mine; };
  const kind = (id: unknown): Connector => { const c = CONNECTORS.find((x) => x.id === id); if (!c) throw new ConnectorError('missing', 'Unknown connector'); return c; };
  /** What came from another device with the code that is being typed right now. */
  const here = new Set<string>();
  const all: Record<string, Ask> = {
    '/api/board': async () => ({ demo: desk.demo ?? false, ...(await board(desk.db, now())), sources: await shown(desk.db), kinds: CONNECTORS.map(({ id, name, fields, steps, capabilities }) => ({ id, name, fields, steps, capabilities })) }),
    '/api/look': () => turn(async () => ({ from: await look(desk.db, now()) })),
    '/api/sync': (_, body) => turn(async () => (desk.demo ? { read: 0, trouble: [] } : sync(desk.db, await live(desk), now, body?.force === true))),
    '/api/connect': async (_, body) => {
      const c = kind(body.connector), given = tried(c, body.values ?? {}), twin = same(await desk.db.all<{ id: number }>('SELECT source_id id FROM products'), await listSources(desk.db), c, given);
      // What is tried is what will be kept: an optional field that is left empty keeps what the same connection already had.
      const values = { ...given, ...Object.fromEntries(c.fields.filter((f) => f.optional && !f.secret && !given[f.key] && twin?.fields[f.key]).map((f) => [f.key, twin!.fields[f.key]])) }, a = await desk.attempt(c, values);
      await probe(c, a.ctx);
      return turn(async () => ({ id: await keepOne(desk.db, c, Object.fromEntries(c.fields.filter((f) => !f.secret && values[f.key]).map((f) => [f.key, values[f.key]])), a.keep, now()) }));
    },
    '/api/hand-over': async (_, body) => {
      if (!desk.handOver) throw new ConnectorError('missing', 'Only a Mac can send it');
      const list = await listSources(desk.db), strong: string[] = [];
      if (body?.anyway !== true) for (const s of list) { const c = kind(s.connector); if (await c.strong?.(await desk.saved(s, c))) strong.push(c.name); }
      return strong.length ? { strong } : { code: await desk.handOver(list) };
    },
    '/api/hand-send': async () => { await desk.handSend?.(); return {}; },
    '/api/hand-show': async () => { await desk.handShow?.(); return {}; },
    '/api/hand-in': async (_, body) => {
      if (!desk.handIn) throw new ConnectorError('missing', 'There is no file from another device');
      let kept = 0, last: unknown = null; const failed: { name: string; which: string; trouble: Trouble; message: string }[] = [], code = String(body.code ?? '');
      for (const x of await desk.handIn(code, typeof body.file === 'string' ? body.file : undefined)) {
        // Tried again for the rest: what is here already is not asked, and not counted, a second time.
        const key = JSON.stringify([code, x.connector.id, x.fields]); if (here.has(key)) continue;
        // What the same connection already has and the file does not say stays, and is tried together with the rest.
        for (const [k, v] of Object.entries(same(await desk.db.all('SELECT source_id id FROM products'), await listSources(desk.db), x.connector, x.fields)?.fields ?? {})) if (!x.fields[k] && x.connector.fields.some((f) => f.key === k && f.optional && !f.secret)) x.fields[k] = v;
        try {
          await probe(x.connector, x.ctx);
          await turn(() => keepOne(desk.db, x.connector, x.fields, x.keep, now()));
          kept++; here.add(key);
        } catch (e) { last = e; failed.push({ name: x.connector.name, which: x.fields[x.connector.fields.find((f) => !f.secret && !f.optional)?.key ?? ''] ?? '', trouble: e instanceof ConnectorError ? e.trouble : 'schema', message: e instanceof ConnectorError ? e.message : '' }); }
      }
      if (!kept && last && !here.size) throw last;
      if (!failed.length) { here.clear(); await desk.handDone?.(); }
      return { kept, failed };
    },
    '/api/hand-done': async () => { here.clear(); await desk.handDone?.(); return {}; },
    '/api/disconnect': (_, body) => turn(async () => { const list = await listSources(desk.db), s = list.find((x) => x.id === Number(body.id)); if (s) { await askTwins(desk, s, list); await desk.forget(s.id, kind(s.connector)); await removeSource(desk.db, s.id); } return {}; }),
    '/api/released': (_, body) => turn(async () => {
      const day = String(body.day ?? '');
      if (day && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)))) throw new ConnectorError('schema', 'This is not a day');
      await saveReleased(desk.db, 'user', String(body.store), String(body.productId), String(body.version), day || null, typeof body.platform === 'string' ? body.platform : undefined); return {};
    }),
    '/api/fields': (_, body) => turn(async () => { await fill(desk.db, Number(body.id), body.values ?? {}); return {}; }),
  };
  return async (path, body) => { if (!Object.hasOwn(all, path)) throw new ConnectorError('missing', 'Unknown'); return all[path](path, body); };
}

/** Is there a connection to the same thing already? What has to be filled in, secrets aside, says so. Of two old ones it is the
 * one an app is read with. */
function same(used: { id: number }[], list: SourceRow[], c: Connector, fields: Record<string, string>): SourceRow | undefined {
  const mark = (f: Record<string, string>) => JSON.stringify(c.fields.filter((x) => !x.secret && !x.optional).map((x) => f[x.key] ?? '')), all = list.filter((s) => s.connector === c.id && mark(s.fields) === mark(fields));
  return all.find((s) => used.some((u) => u.id === s.id)) ?? all.at(-1);
}
/** Connecting the same thing again only renews its key: a second connection to one app would take its history along when it is
 * removed. */
async function keepOne(db: Db, c: Connector, fields: Record<string, string>, keep: (id: number) => Promise<void>, now: Date): Promise<number> {
  const twin = same(await db.all('SELECT source_id id FROM products'), await listSources(db), c, fields), id = twin?.id ?? await addSource(db, c.id, fields, now);
  try { await keep(id); } catch (e) { if (!twin) await removeSource(db, id); throw e; }
  if (twin) {
    // The new key counts now, not a pointer to the old one.
    const old = Object.fromEntries(Object.entries(twin.fields).filter(([k]) => !c.fields.some((f) => f.secret && f.key === k)));
    await db.batch([['UPDATE sources SET fields = ? WHERE id = ?', JSON.stringify({ ...old, ...fields }), id], ['DELETE FROM notes WHERE key = ?', `source.${id}`], ['UPDATE products SET turn = turn + 1 WHERE source_id = ?', id], ['UPDATE owners SET weak = 0 WHERE source_id = ?', id], ["UPDATE syncs SET next_at = '' WHERE (store, product_id) IN (SELECT store, id FROM products WHERE source_id = ?)", id]]);
  }
  return id;
}

/** Before a connection goes: does another one see its apps too? One that has never given its list is asked now, or their history
 * would be lost. Without a connection this has to wait. A key that no longer works sees nothing. */
async function askTwins(desk: Desk, s: SourceRow, list: SourceRow[]): Promise<void> {
  for (const x of list) {
    const c = CONNECTORS.find((k) => k.id === x.connector); if (!c || x.id === s.id || x.connector !== s.connector || (await sourceNote(desk.db, x.id)).seen) continue;
    try { await saveProducts(ofSource(desk.db, x.id), x.id, await c.products(await desk.saved(x, c))); await setSourceNote(ofSource(desk.db, x.id), x.id, { seen: new Date().toISOString() }); } catch (e) { if (!(e instanceof ConnectorError) || e.trouble === 'network' || e.trouble === 'quota') throw e; }
  }
}

/** A key that cannot be read stops its own connection, not the others. */
const gone = (c: Connector, f: Record<string, string>): Context => ({ now: () => new Date(), field: open(c, f), get: async () => { throw new ConnectorError('auth', 'The key could not be read'); } });

/** Every saved connection with an open door. Anything but trouble with a key, such as a phone whose time is up, ends it all. */
export async function live(desk: Desk): Promise<Live[]> {
  const out: Live[] = [];
  for (const s of await listSources(desk.db)) { const connector = CONNECTORS.find((c) => c.id === s.connector); if (connector) out.push({ id: s.id, connector, ctx: await desk.saved(s, connector).catch((e) => { if (e instanceof ConnectorError) return gone(connector, s.fields); throw e; }) }); }
  return out;
}

const NAMES = [...DOWNLOAD].map((x) => `'${x}'`).join(', ');
export async function board(db: Db, now: Date): Promise<Board> {
  // Two times the longest period, counted back from the newest day of the app that is furthest behind.
  const [{ last }] = await db.all<{ last: string | null }>("SELECT min(d) last FROM (SELECT max(day) d FROM metrics WHERE name LIKE 'installs.%' GROUP BY store, product_id)"), from = new Date((last ? Date.parse(last) : now.getTime()) - 200 * 864e5).toISOString().slice(0, 10), icons = new Map((await db.all<any>('SELECT store, product_id, data FROM icons WHERE data IS NOT NULL')).map((x) => [`${x.store}\n${x.product_id}`, x.data as string]));
  return {
    now: now.toISOString(), apps: await db.all('SELECT id, name FROM apps ORDER BY id'), sources: await Promise.all((await listSources(db)).map(async ({ id, connector }) => { const { trouble } = await sourceNote(db, id); return { id, connector, ...(trouble ? { trouble } : {}) }; })), products: (await listProducts(db)).map((p) => ({ ...p, icon: icons.get(`${p.store}\n${p.id}`) })),
    releases: await db.all("SELECT 'release' type, store, product_id productId, platform, version, state, raw, created_at createdAt, rollout, seen_at seenAt, released_at releasedAt, released_by releasedBy FROM releases"),
    steps: await db.all('SELECT store, product_id productId, platform, version, state, at FROM release_steps'),
    reviews: (await db.all<any>('SELECT * FROM reviews WHERE gone_at IS NULL')).map((r) => ({ type: 'review', store: r.store, productId: r.product_id, id: r.id, rating: r.rating, title: r.title, body: r.body, author: r.author, place: r.place, version: r.version, at: r.at, seenAt: r.seen_at, ...(r.reply ? { reply: { body: r.reply, at: r.reply_at } } : {}) })),
    changes: await db.all('SELECT store, product_id productId, id, at, rating, title, body FROM review_changes ORDER BY at'),
    metrics: (await db.all<any>("SELECT * FROM metrics WHERE day >= ? OR name LIKE 'version.%'", from)).map((m) => ({ type: 'metric', store: m.store, productId: m.product_id, day: m.day, name: m.name, value: m.value, dims: JSON.parse(m.dims), complete: !!m.complete, seenAt: m.seen_at })),
    history: {
      days: await db.all(`SELECT store, product_id productId, day, sum(value) value, min(seen_at) seenAt FROM metrics WHERE name IN (${NAMES}) GROUP BY store, product_id, day`),
      places: await db.all(`SELECT store, product_id productId, json_extract(dims, '$.country') country, min(day) day FROM metrics WHERE name IN (${NAMES}) AND value > 0 AND country IS NOT NULL GROUP BY store, product_id, country`),
    },
    arrivals: await db.all("SELECT store, product_id productId, day, name, at, value FROM arrivals WHERE at > coalesce((SELECT value FROM notes WHERE key = 'look.from'), '9')"),
    from: await note(db, 'look.from'),
    syncs: await listSyncs(db),
  };
}

/** The window sees only the optional fields that are not secret: it needs them to let the user change them. */
const shown = async (db: Db) => Promise.all((await listSources(db)).map(async (s) => { const f = CONNECTORS.find((c) => c.id === s.connector)?.fields ?? []; const { trouble } = await sourceNote(db, s.id); return { id: s.id, connector: s.connector, ...(trouble ? { trouble } : {}), fields: Object.fromEntries(f.filter((x) => x.optional && !x.secret && s.fields[x.key]).map((x) => [x.key, s.fields[x.key]])) }; }));

function tried(c: Connector, given: Record<string, unknown>): Record<string, string> {
  const values = Object.fromEntries(c.fields.map((f) => [f.key, String(given[f.key] ?? '').trim()])), gap = c.fields.find((f) => !f.optional && !values[f.key]);
  if (gap) throw new ConnectorError('missing', `${gap.label} is empty`);
  // A typed secret is the secret itself. Only the command line may point to a file.
  if (c.fields.some((f) => f.secret && values[f.key].startsWith('@'))) throw new ConnectorError('auth', 'This is not a key');
  return values;
}

/** Tries the key first: a connection that does not work is never saved. */
async function probe(c: Connector, ctx: Context): Promise<void> {
  const products = await c.products(ctx);
  if (!products.length) throw new ConnectorError('permission', 'This key does not see any app');
  await c.read(ctx, c.capabilities[0], products[0], '2000-01-01');
}

/** Fills optional fields of a connection that already works, for example the vendor number. Secrets are not changed here. */
async function fill(db: Db, id: number, given: Record<string, unknown>): Promise<void> {
  const row = (await listSources(db)).find((s) => s.id === id), c = CONNECTORS.find((x) => x.id === row?.connector);
  if (!row || !c) throw new ConnectorError('missing', 'Unknown connection');
  const fields = { ...row.fields };
  for (const f of c.fields) if (!f.secret && f.optional && typeof given[f.key] === 'string') { const v = (given[f.key] as string).trim(); if (v) fields[f.key] = v; else delete fields[f.key]; }
  await db.batch([['UPDATE sources SET fields = ? WHERE id = ?', JSON.stringify(fields), id], [`UPDATE syncs SET next_at = '' WHERE ${JSON.stringify(fields) === JSON.stringify(row.fields) ? 'trouble IS NOT NULL AND ' : ''}(store, product_id) IN (SELECT store, id FROM products WHERE source_id = ?)`, id]]);
}
