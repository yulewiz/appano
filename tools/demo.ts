// Fills a separate file with made up apps, so the window can be looked at without any key:  npm run demo
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addSource, listProducts, saveProduct, saveRows } from '../src/core/db.ts';
import type { Metric, Release, Review, Row } from '../src/core/types.ts';
import { memory, openDb } from '../src/desk/node.ts';
import { serve } from '../src/desk/server.ts';

const file = join(tmpdir(), 'appano-demo.db'); for (const x of ['', '-wal', '-shm']) rmSync(file + x, { force: true });
const db = await openDb(file), now = new Date(), day = (n: number) => new Date(now.getTime() - n * 864e5).toISOString().slice(0, 10), at = (h: number) => new Date(now.getTime() - h * 36e5);
let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const ios = await addSource(db, 'app-store-connect', {}, now), play = await addSource(db, 'google-play', {}, now);
const APPS: [string, string, string | null, number][] = [['Inkwell', '1', 'com.example.inkwell', 60], ['Driftmap', '2', null, 24]];
const rel = (store: string, productId: string, version: string, state: Release['state'], age: number, rollout?: number): Release => ({ type: 'release', store, productId, version, platform: store === 'app-store' ? 'ios' : 'android', state, raw: state, createdAt: at(age * 24).toISOString(), ...(rollout ? { rollout } : {}) });
const rev = (store: string, productId: string, id: string, rating: number, title: string, body: string, place: string, age: number, reply?: string): Review => ({ type: 'review', store, productId, id, rating, title, body, place, at: at(age * 24).toISOString(), ...(reply ? { reply: { body: reply, at: at(age * 24 - 5).toISOString() } } : {}) });
for (const [name, id, pack, base] of APPS) {
  await saveProduct(db, ios, { store: 'app-store', id, name, platform: 'ios', ...(pack ? { bundle: pack } : {}) });
  if (pack) await saveProduct(db, play, { store: 'google-play', id: pack, name: pack, platform: 'android', bundle: pack });
  const rows: Row[] = [];
  const late = pack ? 4 : 1;
  for (const [store, pid, share, late, metric] of [['app-store', id, 0.62, 1, 'installs.first'], ...(pack ? [['google-play', pack, 0.38, 4, 'installs.users']] : [])] as [string, string, number, number, string][]) for (let n = 120; n >= late; n--) for (const [c, w] of [['US', 0.4], ['TR', 0.22], ['DE', 0.14], ['GB', 0.1], ['JP', 0.08], ['BR', 0.06]] as [string, number][])
    rows.push({ type: 'metric', store, productId: pid, day: day(n), name: metric, value: Math.round(base * share * w * (1.6 - n / 200) * (0.6 + rnd() * 0.8) * (n < 24 && n > 18 ? 1.8 : 1)), dims: { country: c }, complete: true } satisfies Metric);
  // The last two days came an hour ago, the rest two days ago.
  await saveRows(db, rows.filter((r) => r.type === 'metric' && r.day < day(late + 1)), at(50)); await saveRows(db, rows, at(1));
}
await saveRows(db, [rel('app-store', '1', '3.1', 'in_review', 1), rel('app-store', '1', '3.0', 'live', 21, 100), rel('app-store', '1', '2.9', 'replaced', 60), rel('google-play', 'com.example.inkwell', '3.1', 'approved', 1), rel('google-play', 'com.example.inkwell', '3.0', 'live', 21), rel('app-store', '2', '1.8', 'in_review', 2), rel('app-store', '2', '1.7', 'rolling_out', 9, 20),
  rev('app-store', '1', 'a', 2, 'Widget stopped updating', 'Since 3.0 the home screen widget shows old notes. Restarting my phone fixes it for a day.', 'US', 1), rev('google-play', 'com.example.inkwell', 'b', 5, '', 'Kapak renklerini çok sevdim. Klasörleri sürükleyebilsem mükemmel olurdu.', 'tr', 2), rev('app-store', '1', 'd', 1, 'Lost my notes', 'After the update the app opened empty. Everything is gone.', 'GB', 6, 'So sorry! 3.0.1 brings them back, they were never deleted.'), rev('app-store', '2', 'c', 4, 'Lovely maps', 'Offline download would make it five stars.', 'DE', 3, 'Thank you! Offline maps are on the way.')], at(30));
await saveRows(db, [rel('app-store', '1', '3.0', 'live', 21, 100), rel('app-store', '2', '1.8', 'rejected', 2)], at(5));
await saveRows(db, [rev('app-store', '1', 'd', 5, 'Everything is back', 'Fixed within a day, and a real person answered me.', 'GB', 6, 'So sorry! 3.0.1 brings them back, they were never deleted.')], at(3));
await db.batch([['INSERT INTO notes VALUES(?, ?)', 'look.last', at(15).toISOString()]]);
await db.run("INSERT INTO release_steps VALUES('app-store','1','ios','3.0','live',?)", at(20 * 24).toISOString());
for (const p of await listProducts(db)) for (const c of ['releases', 'reviews', 'installs']) await db.run('INSERT INTO syncs(store, product_id, capability, tried_at, ok_at, next_at, revision) VALUES(?,?,?,?,?,?,9)', p.store, p.id, c, now.toISOString(), now.toISOString(), '9999');
const s = serve(db, memory()); s.listen(Number(process.env.PORT ?? 4518), '127.0.0.1', () => console.log('Appano with made up apps: http://127.0.0.1:' + (s.address() as { port: number }).port));
