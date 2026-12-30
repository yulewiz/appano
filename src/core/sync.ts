// The loop that keeps the board fresh. It asks each source only when its time has come, remembers what went wrong per
// capability, and waits longer after each failure. One broken permission never stops the rest.
import { dropGone, giveUp, listProducts, listSyncs, mend, ofApp, ofSource, passOn, saveProducts, saveReleased, saveRows, setSourceNote, sourceNote, stopped, type Db } from './db.ts';
import { ensure } from './errors.ts';
import { ConnectorError, type Capability, type Connector, type Context, type Product, type Trouble } from './types.ts';

export interface Live { id: number; connector: Connector; ctx: Context }
const MIN = 60_000, DAY = 864e5, FIRST_DAYS = 190; // two times 90 days, and the days a store is late
/** Trouble the user has to fix: asking again every few minutes does not help, once a day is enough. A right that was just
 * given may take the store hours to apply, so that one is tried more often. A key that worked is not given up after one no. */
const USER = new Set<Trouble>(['auth', 'missing', 'absent', 'schema']);

export const wait = (trouble: Trouble, fails: number, retryAfter?: number): number =>
  retryAfter ? retryAfter * 1000 : trouble === 'auth' && fails < 4 ? 60 * MIN : USER.has(trouble) ? DAY : trouble === 'permission' ? 3 * 60 * MIN : Math.min(6 * 60, 5 * 2 ** Math.min(fails - 1, 10)) * MIN;

/** First day to ask for: a few days back from the last one we have, because stores correct recent days. */
export async function since(db: Db, store: string, id: string, capability: Capability, c: Connector, now: Date, known = true): Promise<string> {
  const back = (n: number, from = now) => new Date(from.getTime() - n * DAY).toISOString().slice(0, 10), oldest = back(Math.min(FIRST_DAYS, c.historyDays ?? FIRST_DAYS));
  if (capability !== 'installs') return '2000-01-01';
  const [{ day }] = await db.all<{ day: string | null }>("SELECT max(day) day FROM metrics WHERE store = ? AND product_id = ? AND name LIKE 'installs.%'", store, id);
  return day && known ? back(c.correctsDays ?? 3, new Date(day)) : oldest;
}

/** The public store page. `dated`: its versions were read just now, so a day without a version name can be about the one that is out. `null`: nothing was read, only a page that was never asked for is.
 * Once a day, and the picture only when the store shows another one. An app without an icon keeps its letter, that is no trouble. */
async function page(db: Db, s: Live, p: Product, now: Date, force: boolean, dated: boolean | null): Promise<void> {
  const [old] = await db.all<{ url: string | null; data: string | null; tried_at: string }>('SELECT url, data, tried_at FROM icons WHERE store = ? AND product_id = ?', p.store, p.id);
  if (!s.connector.page || (old && !force && (dated === null || Date.parse(old.tried_at) > now.getTime() - DAY))) return;
  let url = old?.url ?? null, data = old?.data ?? null;
  try {
    const { icon: found, version, releasedAt } = await s.connector.page(s.ctx, p);
    if (releasedAt && (version || dated)) await saveReleased(db, 'store', p.store, p.id, version ?? null, releasedAt);
    if (found && (found !== url || !data)) { const x = ensure(await s.ctx.get(found), 'Icon').text(); if (x.startsWith('data:image/')) { url = found; data = x; } }
  } catch (e) { if (!(e instanceof ConnectorError)) throw e; }
  await db.run('INSERT OR REPLACE INTO icons(store, product_id, url, data, tried_at) VALUES(?, ?, ?, ?, ?)', p.store, p.id, url, data, now.toISOString());
}

export interface Report { read: number; trouble: { store: string; capability: string; trouble: Trouble; message: string }[] }

export async function sync(db: Db, live: Live[], now: () => Date, force = false): Promise<Report> {
  const out: Report = { read: 0, trouble: [] }, iso = () => now().toISOString();
  await mend(db, now());
  for (const s of live) {
    const mine = async () => (await listProducts(db)).filter((p) => p.sourceId === s.id), known = await mine(), said = await sourceNote(db, s.id);
    let state = await listSyncs(db);
    const find = (p: Product, cap: string) => state.find((y) => y.store === p.store && y.productId === p.id && y.capability === cap), fresh = (x: { revision: number }) => x.revision < (s.connector.revision ?? 0);
    // Even the refresh button waits when the store asked for it.
    // Nobody asks for more than a day: a time further away comes from a clock that was wrong.
    const rest = (x: { trouble?: Trouble | null; next?: string; asked?: boolean }) => !!x.trouble && (!force || x.trouble === 'quota' || !!x.asked) && (x.next ?? '') > iso() && x.next! <= new Date(now().getTime() + DAY + 5 * MIN).toISOString();
    const due = (p: Product, cap: string) => { const x = find(p, cap); return !x || (!rest({ trouble: x.trouble, next: x.nextAt, asked: !!x.asked }) && (force || x.nextAt <= iso() || (!x.trouble && fresh(x)))); };
    if (rest(said)) { if (force) out.trouble.push({ store: s.connector.id, capability: 'products', trouble: said.trouble!, message: said.message ?? '' }); continue; }
    // Its list is asked for when there is something to read, and once a day: a new app may have come.
    if (!force && !said.trouble && said.seen && Math.abs(Date.parse(said.seen) - now().getTime()) < DAY && !known.some((p) => s.connector.capabilities.some((c) => due(p, c)))) {
      for (const p of known) await unless(() => page(ofApp(db, s.id, p), s, p, now(), false, null));
      continue;
    }
    try {
      await saveProducts(ofSource(db, s.id), s.id, await s.connector.products(s.ctx));
      await setSourceNote(ofSource(db, s.id), s.id, { seen: iso() });
    } catch (e) {
      if (stopped(e)) continue;
      if (!(e instanceof ConnectorError)) throw e;
      out.trouble.push({ store: s.connector.id, capability: 'products', trouble: e.trouble, message: e.message });
      const fails = (said.fails ?? 0) + 1;
      await unless(async () => {
        await setSourceNote(ofSource(db, s.id), s.id, { ...(said.seen ? { seen: said.seen } : {}), trouble: e.trouble, message: e.message, fails, ...(e.retryAfter ? { asked: true } : {}), next: new Date(now().getTime() + wait(e.trouble, fails, e.retryAfter)).toISOString() });
        // Its key does not open anything now. Another connection may still see the same apps.
        if (e.trouble === 'auth' || e.trouble === 'permission') await passOn(ofSource(db, s.id), s.id, known);
        for (const p of await mine()) for (const c of s.connector.capabilities) await mark(ofApp(db, s.id, p), p.store, p.id, c, now(), e, s.connector);
      });
      continue;
    }
    state = await listSyncs(db);
    for (const p of await mine()) {
      const own = ofApp(db, s.id, p); let dated = false, wait_: ConnectorError | null = null;
      const there = await unless(async () => {
        for (const cap of s.connector.capabilities) {
          if (!due(p, cap)) { const x = find(p, cap); if (force && x) out.trouble.push({ store: p.store, capability: cap, trouble: x.trouble!, message: x.message ?? '' }); continue; }
          try {
            // Asked to wait for one thing: the next question would only be refused too.
            if (wait_) throw wait_;
            const x = find(p, cap), known = !!x?.okAt && !fresh(x), from = await since(db, p.store, p.id, cap, s.connector, now(), known), rows = await s.connector.read(s.ctx, cap, p, from);
            // The first read, or one that goes back to the first day once more, brings history up to the newest day there was.
            const old = cap !== 'installs' || known ? '' : (await db.all<{ day: string | null }>("SELECT max(day) day FROM metrics WHERE store = ? AND product_id = ? AND name LIKE 'installs.%'", p.store, p.id))[0].day ?? iso().slice(0, 10);
            await saveRows(own, rows, now(), cap === 'reviews' && s.connector.allReviews ? p : undefined, cap === 'installs', old);
            if (cap === 'installs' && !known) await own.run('UPDATE products SET asked = min(coalesce(asked, ?), ?) WHERE store = ? AND id = ?', from, from, p.store, p.id);
            if (cap === 'releases') { await dropGone(own, p.store, p.id, rows); dated = true; }
            await mark(own, p.store, p.id, cap, now(), null, s.connector); out.read++;
          } catch (e) {
            if (!(e instanceof ConnectorError)) throw e;
            if (e.trouble === 'quota') wait_ = e;
            // Another connection may be allowed to read it.
            if ((e.trouble === 'permission' || e.trouble === 'auth') && await giveUp(own, s.id, p)) return;
            await mark(own, p.store, p.id, cap, now(), e, s.connector);
            out.trouble.push({ store: p.store, capability: cap, trouble: e.trouble, message: e.message });
          }
        }
      });
      // After the versions, so that the day has a version to belong to.
      if (there) await unless(() => page(own, s, p, now(), force, dated));
    }
  }
  return out;
}

/** `false`: the connection was removed while the store was answering, so nothing more was written. */
async function unless(f: () => Promise<void>): Promise<boolean> { try { await f(); return true; } catch (e) { if (stopped(e)) return false; throw e; } }

async function mark(db: Db, store: string, id: string, cap: Capability, now: Date, e: ConnectorError | null, c: Connector): Promise<void> {
  const [old] = await db.all<{ fails: number; ok_at: string | null; revision: number }>('SELECT fails, ok_at, revision FROM syncs WHERE store = ? AND product_id = ? AND capability = ?', store, id, cap);
  const fails = e ? (old?.fails ?? 0) + 1 : 0, next = new Date(now.getTime() + (e ? wait(e.trouble, fails, e.retryAfter) : c.everyMinutes * MIN)).toISOString();
  await db.run('INSERT OR REPLACE INTO syncs(store, product_id, capability, tried_at, ok_at, trouble, message, next_at, fails, revision, asked) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    store, id, cap, now.toISOString(), e ? old?.ok_at ?? null : now.toISOString(), e?.trouble ?? null, e?.message ?? null, next, fails, e ? old?.revision ?? 0 : c.revision ?? 0, e?.retryAfter ? 1 : 0);
}
