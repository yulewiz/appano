// Two made up apps, so Appano can be looked at without a key. Nothing here is real and nothing is asked from a store.
import { addSource, listProducts, saveProduct, saveRows, setSourceNote, type Db } from './db.ts';
import type { Metric, Release, Review, Row } from './types.ts';

const svg = (x: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${x}</svg>`)}`;
const ICON: Record<string, string> = {
  Inkwell: svg('<path fill="#2b2a6b" d="M0 0h64v64H0z"/><path fill="#fff" d="M32 11c9 12 14 18 14 26a14 14 0 01-28 0c0-8 5-14 14-26z"/><path fill="none" stroke="#2b2a6b" stroke-width="3.4" stroke-linecap="round" d="M26 38a6.5 6.5 0 006.5 6.5"/>'),
  Driftmap: svg('<path fill="#0f7a6c" d="M0 0h64v64H0z"/><path fill="#12a08d" d="M0 42c12-7 20 5 32-1s20-7 32 0v23H0z"/><path fill="#ffe9a8" d="M32 12a14 14 0 0114 14c0 9-14 23-14 23S18 35 18 26a14 14 0 0114-14z"/><circle cx="32" cy="26" r="5.5" fill="#0f7a6c"/>'),
};

/** Fills an empty, migrated database. */
export async function fillDemo(db: Db, now: Date): Promise<void> {
  const day = (n: number) => new Date(now.getTime() - n * 864e5).toISOString().slice(0, 10), at = (h: number) => new Date(now.getTime() - h * 36e5);
  let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const ios = await addSource(db, 'app-store-connect', {}, now), play = await addSource(db, 'google-play', {}, now);
  const APPS: [string, string, string | null, number][] = [['Inkwell', '1', 'com.example.inkwell', 60], ['Driftmap', '2', null, 24]];
  const rel = (store: string, productId: string, version: string, state: Release['state'], age: number, rollout?: number): Release => ({ type: 'release', store, productId, version, platform: store === 'app-store' ? 'ios' : 'android', state, raw: state, createdAt: at(age * 24).toISOString(), ...(rollout ? { rollout } : {}) });
  const rev = (store: string, productId: string, id: string, rating: number, title: string, body: string, place: string, age: number, reply?: string): Review => ({ type: 'review', store, productId, id, rating, title, body, place, at: at(age * 24).toISOString(), ...(reply ? { reply: { body: reply, at: at(age * 24 - 5).toISOString() } } : {}) });
  for (const [name, id, pack, base] of APPS) {
    await saveProduct(db, ios, { store: 'app-store', id, name, platform: 'ios', ...(pack ? { bundle: pack } : {}) });
    if (pack) await saveProduct(db, play, { store: 'google-play', id: pack, name: pack, platform: 'android', bundle: pack });
    await db.run('INSERT INTO icons VALUES(?, ?, ?, ?, ?)', 'app-store', id, 'made up', ICON[name], now.toISOString());
    const rows: Row[] = [];
    const late = pack ? 4 : 1;
    for (const [store, pid, share, late, metric] of [['app-store', id, 0.62, 1, 'installs.first'], ...(pack ? [['google-play', pack, 0.38, 4, 'installs.users']] : [])] as [string, string, number, number, string][]) for (let n = 120; n >= late; n--) for (const [c, w] of [['US', 0.4], ['TR', 0.22], ['DE', 0.14], ['GB', 0.1], ['JP', 0.08], ['BR', 0.06]] as [string, number][])
      rows.push({ type: 'metric', store, productId: pid, day: day(n), name: metric, value: Math.round(base * share * w * (1.6 - n / 200) * (0.6 + rnd() * 0.8) * (n < 21 && n > 13 ? 1.7 : 1)), dims: { country: c }, complete: true } satisfies Metric);
    // The last two days came an hour ago, the rest two days ago.
    await saveRows(db, rows.filter((r) => r.type === 'metric' && r.day < day(late + 1)), at(50)); await saveRows(db, rows, at(1));
  }
  await saveRows(db, [rel('app-store', '1', '3.1', 'in_review', 1), rel('app-store', '1', '3.0', 'live', 21, 100), rel('app-store', '1', '2.9', 'replaced', 60), rel('google-play', 'com.example.inkwell', '3.1', 'approved', 1), rel('google-play', 'com.example.inkwell', '3.0', 'live', 21), rel('app-store', '2', '1.8', 'in_review', 2), rel('app-store', '2', '1.7', 'rolling_out', 9, 20),
    rev('app-store', '1', 'a', 2, 'Widget stopped updating', 'Since 3.0 the home screen widget shows old notes. Restarting my phone fixes it for a day.', 'US', 1), rev('google-play', 'com.example.inkwell', 'b', 5, '', 'Kapak renklerini çok sevdim. Klasörleri sürükleyebilsem mükemmel olurdu.', 'tr', 2), rev('app-store', '1', 'd', 1, 'Lost my notes', 'After the update the app opened empty. Everything is gone.', 'GB', 6, 'So sorry! 3.0.1 brings them back, they were never deleted.'), rev('app-store', '2', 'c', 4, 'Lovely maps', 'Offline download would make it five stars.', 'DE', 3, 'Thank you! Offline maps are on the way.')], at(30));
  await saveRows(db, [rel('app-store', '1', '3.0', 'live', 21, 100), rel('app-store', '2', '1.8', 'rejected', 2)], at(5));
  await saveRows(db, [rev('app-store', '1', 'd', 5, 'Everything is back', 'Fixed within a day, and a real person answered me.', 'GB', 6, 'So sorry! 3.0.1 brings them back, they were never deleted.')], at(3));
  // 3.0 came out 20 days ago, people moved to it day by day.
  await saveRows(db, Array.from({ length: 19 }, (_, i): Row => ({ type: 'metric', store: 'app-store', productId: '1', day: day(20 - i), name: 'version.update', value: Math.round(900 / (i + 1.4)), dims: { version: '3.0' }, complete: true })), at(50));
  await db.run('INSERT INTO notes VALUES(?, ?)', 'look.last', at(15).toISOString());
  await db.run("INSERT INTO release_steps VALUES('app-store','1','ios','3.0','live',?)", at(20 * 24).toISOString());
  for (const p of await listProducts(db)) for (const c of ['releases', 'reviews', 'installs']) await db.run('INSERT INTO syncs(store, product_id, capability, tried_at, ok_at, next_at, revision) VALUES(?,?,?,?,?,?,9)', p.store, p.id, c, now.toISOString(), now.toISOString(), '9999');
  for (const id of [ios, play]) await setSourceNote(db, id, { seen: now.toISOString() });
}
