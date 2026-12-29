// The loop that keeps the board fresh. It asks each source only when its time has come, remembers what went wrong per
// capability, and waits longer after each failure. One broken permission never stops the rest.
import { dropGone, listProducts, listSyncs, saveProduct, saveReleased, saveRows, type Db } from './db.ts';
import { ensure } from './errors.ts';
import { ConnectorError, type Capability, type Connector, type Context, type Product, type Trouble } from './types.ts';

export interface Live { id: number; connector: Connector; ctx: Context }
const MIN = 60_000, DAY = 864e5, FIRST_DAYS = 90;
/** Trouble the user has to fix: asking again every few minutes does not help, once a day is enough. A right that was just
 * given may take the store hours to apply, so that one is tried more often. A key that worked is not given up after one no. */
const USER = new Set<Trouble>(['auth', 'missing', 'schema']);

export const wait = (trouble: Trouble, fails: number, retryAfter?: number): number =>
  retryAfter ? retryAfter * 1000 : trouble === 'auth' && fails < 4 ? 60 * MIN : USER.has(trouble) ? DAY : trouble === 'permission' ? 3 * 60 * MIN : Math.min(6 * 60, 5 * 2 ** Math.min(fails - 1, 10)) * MIN;

/** First day to ask for: a few days back from the last one we have, because stores correct recent days. */
export async function since(db: Db, store: string, id: string, capability: Capability, c: Connector, now: Date, known = true): Promise<string> {
  const back = (n: number, from = now) => new Date(from.getTime() - n * DAY).toISOString().slice(0, 10), oldest = back(Math.min(FIRST_DAYS, c.historyDays ?? FIRST_DAYS));
  if (capability !== 'installs') return '2000-01-01';
  const [{ day }] = await db.all<{ day: string | null }>("SELECT max(day) day FROM metrics WHERE store = ? AND product_id = ? AND name LIKE 'installs.%'", store, id);
  return day && known ? back(3, new Date(day)) : oldest;
}

/** The public store page. Once a day, and the picture only when the store shows another one. An app without an icon keeps its letter, that is no trouble. */
async function page(db: Db, s: Live, p: Product, now: Date, force: boolean): Promise<void> {
  const [old] = await db.all<{ url: string | null; data: string | null; tried_at: string }>('SELECT url, data, tried_at FROM icons WHERE store = ? AND product_id = ?', p.store, p.id);
  if (!s.connector.page || (old && !force && Date.parse(old.tried_at) > now.getTime() - DAY)) return;
  let url = old?.url ?? null, data = old?.data ?? null;
  try {
    const { icon: found, version, releasedAt } = await s.connector.page(s.ctx, p);
    if (releasedAt) await saveReleased(db, 'store', p.store, p.id, version ?? null, releasedAt);
    if (found && (found !== url || !data)) { const x = ensure(await s.ctx.get(found), 'Icon').text(); if (x.startsWith('data:image/')) { url = found; data = x; } }
  } catch (e) { if (!(e instanceof ConnectorError)) throw e; }
  await db.run('INSERT OR REPLACE INTO icons(store, product_id, url, data, tried_at) VALUES(?, ?, ?, ?, ?)', p.store, p.id, url, data, now.toISOString());
}

export interface Report { read: number; trouble: { store: string; capability: string; trouble: Trouble; message: string }[] }

export async function sync(db: Db, live: Live[], now: () => Date, force = false): Promise<Report> {
  const out: Report = { read: 0, trouble: [] };
  for (const s of live) {
    const known = (await listProducts(db)).filter((p) => p.sourceId === s.id), state = await listSyncs(db);
    const fresh = (x: { revision: number }) => x.revision < (s.connector.revision ?? 0);
    const due = (store: string, id: string, cap: string) => { const x = state.find((y) => y.store === store && y.productId === id && y.capability === cap); return force || !x || x.nextAt <= now().toISOString() || (!x.trouble && fresh(x)); };
    if (known.length && !known.some((p) => s.connector.capabilities.some((c) => due(p.store, p.id, c)))) {
      for (const p of known) await page(db, s, p, now(), false);
      continue;
    }
    let products = known;
    try { for (const p of await s.connector.products(s.ctx)) await saveProduct(db, s.id, p); products = (await listProducts(db)).filter((p) => p.sourceId === s.id); }
    catch (e) {
      if (!(e instanceof ConnectorError)) throw e;
      out.trouble.push({ store: s.connector.id, capability: 'products', trouble: e.trouble, message: e.message });
      for (const p of known) for (const c of s.connector.capabilities) await mark(db, p.store, p.id, c, now(), e, s.connector);
      continue;
    }
    for (const p of products) for (const cap of s.connector.capabilities) {
      if (!due(p.store, p.id, cap)) continue;
      try {
        const rows = await s.connector.read(s.ctx, cap, p, await since(db, p.store, p.id, cap, s.connector, now(), !state.some((x) => x.store === p.store && x.productId === p.id && x.capability === cap && x.okAt && fresh(x))));
        await saveRows(db, rows, now(), cap === 'reviews' && s.connector.allReviews ? p : undefined);
        if (cap === 'releases') await dropGone(db, p.store, p.id, rows);
        await mark(db, p.store, p.id, cap, now(), null, s.connector); out.read++;
      } catch (e) {
        if (!(e instanceof ConnectorError)) throw e;
        await mark(db, p.store, p.id, cap, now(), e, s.connector);
        out.trouble.push({ store: p.store, capability: cap, trouble: e.trouble, message: e.message });
      }
    }
    // After the versions, so that the day has a version to belong to.
    for (const p of products) await page(db, s, p, now(), force);
  }
  return out;
}

async function mark(db: Db, store: string, id: string, cap: Capability, now: Date, e: ConnectorError | null, c: Connector): Promise<void> {
  const [old] = await db.all<{ fails: number; ok_at: string | null; revision: number }>('SELECT fails, ok_at, revision FROM syncs WHERE store = ? AND product_id = ? AND capability = ?', store, id, cap);
  const fails = e ? (old?.fails ?? 0) + 1 : 0, next = new Date(now.getTime() + (e ? wait(e.trouble, fails, e.retryAfter) : c.everyMinutes * MIN)).toISOString();
  await db.run('INSERT OR REPLACE INTO syncs(store, product_id, capability, tried_at, ok_at, trouble, message, next_at, fails, revision) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    store, id, cap, now.toISOString(), e ? old?.ok_at ?? null : now.toISOString(), e?.trouble ?? null, e?.message ?? null, next, fails, e ? old?.revision ?? 0 : c.revision ?? 0);
}
