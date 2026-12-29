// Opens Appano in the browser while the desktop shell is not there yet:  npm start
// Only this computer can reach it, and only a page that got the one-time token from us may ask for anything.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { CONNECTORS } from '../connectors/index.ts';
import { addSource, listProducts, listSources, listSyncs, removeSource, type Db } from '../core/db.ts';
import { sync } from '../core/sync.ts';
import { ConnectorError } from '../core/types.ts';
import type { Board } from '../core/views.ts';
import { context } from '../host/context.ts';
import { signer } from '../host/sign.ts';
import { dataFile, keychain, live, openDb, type Vault } from './node.ts';

const SRC = fileURLToPath(new URL('../', import.meta.url)), FONT = fileURLToPath(new URL('../../node_modules/@fontsource-variable/overpass/files/', import.meta.url));
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export async function board(db: Db, now: Date): Promise<Board> {
  const from = new Date(now.getTime() - 200 * 864e5).toISOString().slice(0, 10);
  return {
    now: now.toISOString(), apps: await db.all('SELECT id, name FROM apps ORDER BY id'), sources: (await listSources(db)).map(({ id, connector, addedAt }) => ({ id, connector, addedAt })), products: await listProducts(db),
    releases: await db.all("SELECT 'release' type, store, product_id productId, platform, version, state, raw, created_at createdAt, rollout, seen_at seenAt FROM releases"),
    steps: await db.all('SELECT store, product_id productId, platform, version, state, at FROM release_steps'),
    reviews: (await db.all<any>('SELECT * FROM reviews')).map((r) => ({ type: 'review', store: r.store, productId: r.product_id, id: r.id, rating: r.rating, title: r.title, body: r.body, author: r.author, place: r.place, version: r.version, at: r.at, ...(r.reply ? { reply: { body: r.reply, at: r.reply_at } } : {}) })),
    metrics: (await db.all<any>('SELECT * FROM metrics WHERE day >= ?', from)).map((m) => ({ type: 'metric', store: m.store, productId: m.product_id, day: m.day, name: m.name, value: m.value, dims: JSON.parse(m.dims), complete: !!m.complete })),
    syncs: await listSyncs(db),
  };
}

/** The window sees only the optional fields that are not secret: it needs them to let the user change them. */
const shown = async (db: Db) => (await listSources(db)).map((s) => { const f = CONNECTORS.find((c) => c.id === s.connector)?.fields ?? []; return { id: s.id, connector: s.connector, fields: Object.fromEntries(f.filter((x) => x.optional && !x.secret && s.fields[x.key]).map((x) => [x.key, s.fields[x.key]])) }; });

const read = async (q: IncomingMessage): Promise<any> => { let n = 0; const parts: Buffer[] = []; for await (const b of q) { n += b.length; if (n > 1e6) throw new Error('Too large'); parts.push(b); } return JSON.parse(Buffer.concat(parts).toString() || '{}'); };

export function serve(db: Db, vault: Vault, token = randomBytes(24).toString('hex')): Server {
  let running: Promise<unknown> = Promise.resolve();
  const s = createServer(async (q, a) => {
    const send = (code: number, body: string | Buffer, type: string) => { a.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' }); a.end(body); }, json = (code: number, x: unknown) => send(code, JSON.stringify(x), 'application/json');
    try {
      const { port } = s.address() as { port: number }, path = new URL(q.url ?? '/', 'http://x').pathname;
      if (q.headers.host !== `127.0.0.1:${port}`) return json(403, { error: 'Not here' });
      if (path.startsWith('/api/')) {
        if (q.headers['x-appano'] !== token) return json(403, { error: 'Not allowed' });
        if (path === '/api/board' && q.method === 'GET') return json(200, { ...(await board(db, new Date())), sources: await shown(db), kinds: CONNECTORS.map(({ id, name, fields, steps, capabilities }) => ({ id, name, fields, steps, capabilities })) });
        if (q.method !== 'POST') return json(405, { error: 'POST only' });
        const body = await read(q);
        // One at a time: two loops at once would ask the stores twice.
        if (path === '/api/sync') { const mine = running.then(async () => sync(db, await live(db, vault), () => new Date(), body.force === true)); running = mine.catch(() => undefined); return json(200, await mine); }
        if (path === '/api/connect') return json(200, { id: await connect(db, vault, String(body.connector), body.values ?? {}) });
        if (path === '/api/disconnect') { for (const f of CONNECTORS.flatMap((c) => c.fields)) if (f.secret) await vault.drop(`${Number(body.id)}.${f.key}`); await removeSource(db, Number(body.id)); return json(200, {}); }
        if (path === '/api/fields') { await fill(db, vault, Number(body.id), body.values ?? {}); return json(200, {}); }
        return json(404, { error: 'Unknown' });
      }
      if (path === '/') return send(200, readFileSync(`${SRC}window/index.html`, 'utf8').replace('%TOKEN%', token), 'text/html; charset=utf-8');
      if (path === '/app.css') return send(200, readFileSync(`${SRC}window/app.css`), 'text/css');
      const font = /^\/font-(latin|latin-ext)\.woff2$/.exec(path);
      if (font) return send(200, readFileSync(`${FONT}overpass-${font[1]}-wght-normal.woff2`), 'font/woff2');
      const m = /^\/((?:window|core)\/[a-zA-Z]+)\.(?:js|ts)$/.exec(path);
      if (m && existsSync(`${SRC}${m[1]}.ts`)) return send(200, stripTypeScriptTypes(readFileSync(`${SRC}${m[1]}.ts`, 'utf8')), 'text/javascript');
      return send(404, '', 'text/plain');
    } catch (e) { return json(e instanceof ConnectorError ? 422 : 500, { error: e instanceof ConnectorError ? e.message : 'Something went wrong' }); }
  });
  return s;
}

/** Tries the key first: a connection that does not work is never saved. */
export async function connect(db: Db, vault: Vault, id: string, given: Record<string, string>): Promise<number> {
  const c = CONNECTORS.find((x) => x.id === id);
  if (!c) throw new ConnectorError('missing', 'Unknown connector');
  const values = Object.fromEntries(c.fields.map((f) => [f.key, String(given[f.key] ?? '').trim()])), gap = c.fields.find((f) => !f.optional && !values[f.key]);
  if (gap) throw new ConnectorError('missing', `${gap.label} is empty`);
  const products = await c.products(context({ connector: c, values, sign: signer() }));
  if (!products.length) throw new ConnectorError('permission', 'This key does not see any app');
  await c.read(context({ connector: c, values, sign: signer() }), c.capabilities[0], products[0], '2000-01-01');
  const row = await addSource(db, id, Object.fromEntries(c.fields.filter((f) => !f.secret && values[f.key]).map((f) => [f.key, values[f.key]])), new Date());
  try { for (const f of c.fields) if (f.secret) await vault.put(`${row}.${f.key}`, values[f.key]); } catch (e) { await removeSource(db, row); throw e; }
  return row;
}

/** Fills optional fields of a connection that already works, for example the vendor number. Secrets are not changed here. */
export async function fill(db: Db, vault: Vault, id: number, given: Record<string, string>): Promise<void> {
  const row = (await listSources(db)).find((s) => s.id === id), c = CONNECTORS.find((x) => x.id === row?.connector);
  if (!row || !c) throw new ConnectorError('missing', 'Unknown connection');
  const fields = { ...row.fields };
  for (const f of c.fields) if (!f.secret && f.optional && typeof given[f.key] === 'string') { const v = given[f.key].trim(); if (v) fields[f.key] = v; else delete fields[f.key]; }
  await db.run('UPDATE sources SET fields = ? WHERE id = ?', JSON.stringify(fields), id);
  await db.run("UPDATE syncs SET next_at = '' WHERE trouble IS NOT NULL AND (store, product_id) IN (SELECT store, id FROM products WHERE source_id = ?)", id);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = serve(await openDb(dataFile()), keychain);
  s.listen(Number(process.env.PORT ?? 4517), '127.0.0.1', () => console.log(`Appano: http://127.0.0.1:${(s.address() as { port: number }).port}`));
}
