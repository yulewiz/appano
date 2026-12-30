// Mistakes a careful look at every page found (December 2026). Each one once showed something wrong or lost something.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, board, live, type Desk } from '../src/desk/api.ts';
import { card } from '../src/core/card.ts';
import { addSource, listProducts, listSources, look, moveProduct, note, ofApp, passOn, removeSource, saveProduct, saveReleased, saveRows, setSourceNote, sourceNote, stopped, type Db } from '../src/core/db.ts';
import { fillDemo } from '../src/core/demo.ts';
import { ensure } from '../src/core/errors.ts';
import { complete, moments } from '../src/core/firsts.ts';
import { news } from '../src/core/news.ts';
import { since } from '../src/core/since.ts';
import { sync, wait } from '../src/core/sync.ts';
import { ConnectorError, type Capability, type Connector, type Context, type Metric, type Product, type Row } from '../src/core/types.ts';
import { countries, downloads, lines, period, shift, type Board } from '../src/core/views.ts';
import { appStore } from '../src/connectors/appStore.ts';
import { googlePlay, parseInstalls, zeros } from '../src/connectors/googlePlay.ts';
import { openDb } from '../src/desk/node.ts';
import { pause, reply } from '../src/host/context.ts';
import { whole } from './helpers.ts';

const T0 = new Date('2026-12-25T09:00:00Z'), HOUR = 3600_000, later = (h: number) => new Date(T0.getTime() + h * HOUR);
const P: Product = { store: 's', id: '1', name: 'Notes', platform: 'ios', bundle: 'com.example.notes' };
const m = (day: string, value: number, country = 'US', o: Partial<Metric> = {}): Metric => ({ type: 'metric', store: 's', productId: '1', day, name: 'installs.first', value, dims: { country }, complete: true, ...o });
const conn = (read: (c: Capability) => Row[] | Promise<Row[]>, o: Partial<Connector> = {}): Connector => ({ id: 's', name: 'S', hosts: [], auth: { type: 'none' }, fields: [], steps: [], capabilities: ['releases', 'reviews', 'installs'], everyMinutes: 60, historyDays: 365, products: async () => [P], read: async (_x, c) => read(c), ...o });
const ctx = {} as Context, rel = (version: string, state: any, o: object = {}): Row => ({ type: 'release', store: 's', productId: '1', version, platform: 'ios', state, raw: state, ...o });
const count = async (db: Db, t: string) => (await db.all<{ n: number }>(`SELECT count(*) n FROM ${t}`))[0].n;

test('an app that two connections see keeps its history when one of them goes', async () => {
  const db = await openDb(':memory:'), a = await addSource(db, 's', {}, T0), b = await addSource(db, 's', {}, T0);
  for (const id of [a, b, a]) await saveProduct(db, id, P);
  assert.equal((await listProducts(db))[0].sourceId, b, 'always the newer one, whoever asked last');
  await saveRows(db, [m('2026-12-20', 5), rel('1.0', 'live')], T0);
  await removeSource(db, b);
  assert.equal((await listProducts(db))[0].sourceId, a); assert.equal(await count(db, 'metrics'), 1); assert.equal(await count(db, 'releases'), 1);
  await removeSource(db, a);
  assert.deepEqual([await count(db, 'products'), await count(db, 'metrics'), await count(db, 'owners')], [0, 0, 0]);
});

test('connecting the same package again renews its key instead of making a second connection', async () => {
  const db = await openDb(':memory:'), kept: [number, string][] = [];
  const answer = { get: async () => reply('Play', 200, '{"releases":[]}'), now: () => T0 };
  const desk: Desk = { db, saved: async () => ctx, forget: async () => {}, attempt: async (_c, v) => ({ ctx: { ...answer, field: (k: string) => v[k] }, keep: async (id) => { kept.push([id, v.serviceAccount]); } }) };
  const ask = api(desk, () => T0), go = (serviceAccount: string, reports = '') => ask('/api/connect', { connector: 'google-play', values: { serviceAccount, packageName: 'com.example.notes', reports } });
  const one = await go('k1', 'bucket'), two = await go('k2');
  assert.equal(one.id, two.id); assert.deepEqual(kept.map((x) => x[1]), ['k1', 'k2']);
  assert.deepEqual((await listSources(db)).map((s) => s.fields), [{ packageName: 'com.example.notes', reports: 'bucket' }], 'what was filled in before stays');
});

test('a connection removed while the store answers leaves nothing behind', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0);
  await sync(db, [{ id, connector: conn(async (c) => { if (c === 'releases') await removeSource(db, id); return c === 'releases' ? [rel('1.0', 'live')] : [m('2026-12-20', 1)]; }), ctx }], () => T0);
  for (const t of ['sources', 'products', 'releases', 'metrics', 'syncs']) assert.equal(await count(db, t), 0, t);
  // The check is part of the write itself: there is no moment in between.
  const next = await addSource(db, 's', {}, T0); assert.notEqual(next, id, 'a number is never used again'); await saveProduct(db, next, P);
  await assert.rejects(saveRows(ofApp(db, id, P), [m('2026-12-20', 1), rel('1.0', 'live')], T0), stopped); assert.deepEqual([await count(db, 'metrics'), await count(db, 'releases')], [0, 0]);
  await saveRows(ofApp(db, next, P), [m('2026-12-20', 1)], T0); assert.deepEqual([await count(db, 'metrics'), await count(db, 'guard')], [1, 0]);
});

test('only an answer says whether a key can do everything', async () => {
  const strong = (status: number) => appStore.strong!({ get: async () => reply('A', status, '{}') } as unknown as Context);
  assert.equal(await strong(200), true); assert.equal(await strong(403), false);
  await assert.rejects(strong(429), (e: ConnectorError) => e.trouble === 'quota'); await assert.rejects(strong(503), (e: ConnectorError) => e.trouble === 'network');
});

test('the version before stops being the one in the store, and a nameless date goes to the only one that is', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0); let rows = [rel('1.0', 'live')], now = T0;
  const run = () => sync(db, [{ id, connector: conn((c) => (c === 'releases' ? rows : [])), ctx }], () => now, true), have = async () => (await db.all<any>('SELECT version, state, released_at at FROM releases ORDER BY version')).map((x) => [x.version, x.state, x.at]);
  await run(); await saveReleased(db, 'store', 's', '1', null, '2026-12-01');
  rows = [rel('2.0', 'live')]; now = later(2); await run(); await saveReleased(db, 'store', 's', '1', null, '2026-12-25');
  assert.deepEqual(await have(), [['1.0', 'replaced', '2026-12-01'], ['2.0', 'live', '2026-12-25']]);
  await saveRows(db, [rel('3.0', 'rolling_out')], now); await saveReleased(db, 'store', 's', '1', null, '2026-12-26');
  assert.equal((await have())[1][2], '2026-12-25', 'with two of them nobody knows which one is meant');
});

test('a corrected report replaces the day and does not count twice', async () => {
  const db = await openDb(':memory:'); await saveRows(db, [m('2026-12-20', 5, 'US'), m('2026-12-20', 5, '', { name: 'version.first', dims: { version: '1.0' } })], T0);
  await saveRows(db, [m('2026-12-20', 5, 'TR')], later(24), undefined, true);
  assert.deepEqual((await db.all<any>('SELECT dims, value, seen_at FROM metrics')).map((x) => [x.dims, x.value, x.seen_at]), [['{"country":"TR"}', 5, T0.toISOString()]], 'moved to another country is not new');
  await saveRows(db, [m('2026-12-20', 5, 'TR'), m('2026-12-20', 3, 'DE')], later(48), undefined, true);
  assert.equal((await db.all<any>("SELECT seen_at FROM metrics WHERE dims LIKE '%DE%'"))[0].seen_at, later(48).toISOString(), 'more than before is new');
});

const B = (metrics: Metric[], o: Partial<Board> = {}): Board => whole({ now: '2026-12-30T12:00:00Z', apps: [{ id: 1, name: 'Notes' }], sources: [], products: [{ ...P, sourceId: 1, appId: 1 }, { ...P, store: 'g', sourceId: 2, appId: 1 }], releases: [], steps: [], reviews: [], changes: [], metrics, history: { days: [], places: [] }, from: null, syncs: [], ...o } as Board);
const run = (store: string, last: string, n: number, value: number, o: Partial<Metric> = {}) => Array.from({ length: n }, (_, i) => m(shift(last, -i), value, 'US', { store, ...o }));

test('total, average, line and countries speak about the same days', () => {
  const b = B([...run('s', '2026-12-28', 40, 10), ...run('g', '2026-12-25', 40, 4)]), w = period(b, 1, 7)!;
  assert.equal(w.total, 70 + 16); assert.equal(w.average, 14, 'a day that is not in yet is not a day with zero');
  assert.equal(period(b, 1, 7, 'g')!.average, 4);
  assert.equal(w.days.at(-1), '2026-12-28'); assert.deepEqual(w.now.map((s) => s.days), [w.days, w.days]);
  assert.equal(w.earlier, 70 + 16); assert.equal(w.before.reduce((a: number, x) => a + (x ?? 0), 0), w.earlier, 'the line adds up to the number');
  assert.equal(countries(b, 1, w.days).reduce((a, x) => a + x.value, 0), w.total);
});

test('an app that is late never hides the days of the others, and only a silent one is not waited for', () => {
  const two = (last: string) => B([...run('s', '2026-12-28', 30, 10), ...run('s', last, 10, 1, { productId: '2' })], { products: [{ ...P, sourceId: 1, appId: 1 }, { ...P, id: '2', bundle: 'b', sourceId: 1, appId: 2 }] } as Partial<Board>);
  assert.equal(downloads(two('2026-11-20'), null, [])[0].whole, '2026-12-28'); assert.deepEqual(downloads(two('2026-12-26'), null, []).map((s) => [s.last, s.whole]), [['2026-12-28', '2026-12-26']]);
  const b = two('2026-12-26'), w = period(b, null, 7)!;
  assert.equal(w.total, 7 * 10 + 5); assert.equal(w.average, 11); assert.equal(countries(b, null, w.days).reduce((a, x) => a + x.value, 0), w.total);
  // The comparison leaves out the same days of the app that is late.
  const c = two('2026-12-26'); c.metrics.push(...run('s', '2026-12-16', 10, 1, { productId: '2' })); c.history.days = []; assert.deepEqual([period(whole(c), null, 7)!.earlier, period(whole(c), null, 7)!.same], [75, false]);
});

test('the first read of Google Play brings the months people can choose', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 'google-play', { packageName: 'com.example.notes', reports: 'b' }, T0), asked: string[] = [];
  const x = { now: () => T0, field: (k: string) => ({ packageName: 'com.example.notes', reports: 'bucket' } as Record<string, string>)[k], get: async (u: string) => { asked.push(u); return reply('P', u.includes('storage') ? 404 : 200, '{}'); } } as unknown as Context;
  await sync(db, [{ id, connector: { ...googlePlay, page: undefined }, ctx: x }], () => T0);
  assert.deepEqual(asked.filter((u) => u.includes('storage')).map((u) => /_(\d{6})_country/.exec(u)![1]), ['202606', '202607', '202608', '202609', '202610', '202611', '202612']);
});

test('the made up apps keep their numbers after a release', async () => {
  const db = await openDb(':memory:'); await fillDemo(db, new Date('2026-12-30T00:00:00Z')); const b = await board(db, new Date('2026-12-30T00:00:00Z')), c = card(b, lines(b, 1).find((l) => l.release.version === '3.0' && l.release.store === 'app-store')!);
  assert.ok(c.after > c.before! / 2, `${c.after} after ${c.before}`);
});

test('one release day belongs to one platform', async () => {
  const db = await openDb(':memory:'); await saveRows(db, [rel('2.0', 'live'), rel('2.0', 'live', { platform: 'mac_os' })], T0);
  await saveReleased(db, 'user', 's', '1', '2.0', '2026-12-20', 'ios');
  assert.deepEqual((await db.all<any>('SELECT platform, released_at at FROM releases ORDER BY platform')).map((x) => [x.platform, x.at]), [['ios', '2026-12-20'], ['mac_os', null]]);
});

test('a review from the evening before is not about the new version', () => {
  const rv = (id: string, at: string) => ({ type: 'review' as const, store: 's', productId: '1', id, rating: 5, body: 'x', at });
  const b = B(run('s', '2026-12-28', 30, 10), { releases: [{ ...(rel('2.0', 'live') as any), seenAt: '', releasedAt: '2026-12-20', releasedBy: 'user' }], reviews: [rv('a', '2026-12-20T04:00:00Z'), rv('b', '2026-12-20T20:00:00Z')] } as Partial<Board>);
  assert.deepEqual(card(b, lines(b, 1)[0]).reviews.map((r) => r.id), ['b']);
});

test('every page of the lists of Apple is read', async () => {
  const pages: Record<string, object> = { 'https://api.appstoreconnect.apple.com/v1/apps': { data: [{ id: '1', attributes: { name: 'A', bundleId: 'a' } }], links: { next: 'https://api.appstoreconnect.apple.com/v1/apps?cursor=2' } }, 'https://api.appstoreconnect.apple.com/v1/apps?cursor=2': { data: [{ id: '2', attributes: { name: 'B', bundleId: 'b' } }] } };
  assert.deepEqual((await appStore.products({ get: async (u: string) => reply('A', 200, JSON.stringify(pages[u])) } as unknown as Context)).map((p) => p.id), ['1', '2']);
});

test('a key that cannot be read stops its own connection only', async () => {
  const db = await openDb(':memory:'); await addSource(db, 'app-store-connect', { keyId: 'gone' }, T0); await addSource(db, 'google-play', { packageName: 'x' }, T0);
  const list = await live({ db, attempt: null as never, forget: async () => {}, saved: async (s) => { if (s.fields.keyId) throw new ConnectorError('auth', 'x'); return ctx; } });
  assert.equal(list.length, 2); assert.equal(list[0].ctx.field('keyId'), 'gone', 'what was filled in is not missing'); await assert.rejects(list[0].ctx.get('https://api.appstoreconnect.apple.com/v1/apps'), (e: ConnectorError) => e.trouble === 'auth');
});

test('the store says how long to wait', () => {
  assert.equal(pause('3600'), 3600); assert.equal(pause('Fri, 25 Dec 2026 10:00:00 GMT', T0.getTime()), 3600); assert.equal(pause(null), undefined); assert.equal(pause('9999999'), 86_400);
  try { ensure(reply('A', 429, '', '3600'), 'X'); assert.fail(); } catch (e) { assert.equal((e as ConnectorError).retryAfter, 3600); assert.equal(wait('quota', 1, 3600), HOUR); }
});

test('a clock that was wrong for a while does not stop anything', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0); let reads = 0;
  const go = (now: Date) => sync(db, [{ id, connector: conn(() => { reads++; return []; }), ctx }], () => now);
  await go(later(24 * 30)); await look(db, later(24 * 30)); const n = reads; await go(T0); assert.ok(reads > n, 'asked again');
  await look(db, T0); assert.equal(await note(db, 'look.last'), T0.toISOString()); assert.equal(await note(db, 'look.from'), null);
});

test('the last review can go too, and an edited one is one piece of news', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0), rv = (o: object = {}): Row => ({ type: 'review', store: 's', productId: '1', id: 'a', rating: 1, body: 'Bad', author: 'x', place: 'TR', at: T0.toISOString(), ...o });
  let list: Row[] = [rv()], now = T0; const run = () => sync(db, [{ id, connector: conn((c) => (c === 'reviews' ? list : []), { allReviews: true }), ctx }], () => now, true);
  await run(); const before = await board(db, now);
  list = [rv({ id: 'b', rating: 5, body: 'Good' })]; now = later(2); await run(); const after = await board(db, now);
  assert.deepEqual(news(before, after).map((x) => x.kind), ['changed']);
  list = []; now = later(4); await run(); assert.equal((await board(db, now)).reviews.length, 0);
});

test('what could not be brought over is said, and the file waits for another try', async () => {
  const db = await openDb(':memory:'); let done = 0, broken = true;
  const x = (name: string, bad: () => boolean) => ({ connector: { ...conn(() => []), id: name, name, fields: [{ key: 'k', label: 'K', kind: 'text' as const, secret: false }], read: async () => { if (bad()) throw new ConnectorError('network', 'no'); return []; } }, fields: { k: name }, ctx, keep: async () => {} });
  const ask = api({ db, saved: async () => ctx, attempt: null as never, forget: async () => {}, handIn: async () => [x('one', () => false), x('two', () => broken)], handDone: async () => { done++; } }, () => T0);
  assert.deepEqual(await ask('/api/hand-in', { code: 'c' }), { kept: 1, failed: [{ name: 'two', which: 'two', trouble: 'network', message: 'no' }] }); assert.equal(done, 0);
  broken = false; assert.deepEqual(await ask('/api/hand-in', { code: 'c' }), { kept: 1, failed: [] }, 'the first one is here already'); assert.equal(done, 1); assert.equal((await listSources(db)).length, 2);
});

/** Two connections that both see the same app. */
const pair = async () => { const db = await openDb(':memory:'), a = await addSource(db, 's', { k: 'a' }, T0), b = await addSource(db, 's', { k: 'b' }, T0); return { db, a, b, owner: async (id = '1') => (await listProducts(db)).find((p) => p.id === id)?.sourceId }; };
const fails = (t: any, after?: number) => async (): Promise<never> => { throw new ConnectorError(t, 'no', after); };

test('an old database learns which connections see an app before one of them goes', async () => {
  const { db, a, b } = await pair();
  await saveProduct(db, b, P); await saveRows(db, [m('2026-12-20', 5)], T0); assert.equal(await count(db, 'owners'), 1, 'the other one has not been asked yet');
  await db.run("UPDATE sources SET connector = 'app-store-connect'");
  const apple = { get: async () => reply('A', 200, JSON.stringify({ data: [{ id: '1', attributes: { name: 'Notes', bundleId: P.bundle } }] })), now: () => T0, field: () => undefined } as unknown as Context;
  await db.run("UPDATE products SET store = 'app-store'"); await db.run("UPDATE metrics SET store = 'app-store'"); await db.run("UPDATE owners SET store = 'app-store'");
  await api({ db, saved: async () => apple, attempt: null as never, forget: async () => {} }, () => T0)('/api/disconnect', { id: b });
  assert.deepEqual((await listProducts(db)).map((p) => p.sourceId), [a]); assert.equal(await count(db, 'metrics'), 1);
});

test('an older connection still brings its own new apps, and takes over when the newer key stops working', async () => {
  const { db, a, b, owner } = await pair(); const Q = { ...P, id: '2', bundle: 'q' }; let now = T0, mine = [P], theirs: () => Promise<Product[]> = async () => [P];
  const go = () => sync(db, [{ id: a, connector: conn(() => [], { products: async () => mine }), ctx }, { id: b, connector: conn(() => [], { products: () => theirs() }), ctx }], () => now);
  await go(); assert.equal(await owner(), b);
  mine = [P, Q]; now = later(25); await go(); assert.equal(await owner('2'), a, 'found without the refresh button');
  theirs = fails('auth'); now = later(27); await go(); assert.equal(await owner(), a); assert.equal((await sourceNote(db, b)).trouble, 'auth');
  assert.deepEqual((await board(db, now)).sources.map((s) => s.trouble), [undefined, 'auth'], 'and the connections page can say it');
  assert.ok(!(await db.all<any>('SELECT trouble FROM syncs')).some((x) => x.trouble), 'the new one starts without the trouble of the old one');
  theirs = async () => [P]; now = later(60); await go(); assert.equal(await owner(), b, 'it works again');
  theirs = async () => []; now = later(90); await go(); assert.equal(await owner(), a, 'it does not see the app any more');
});

test('renewing a connection tries exactly what is kept, and renews the one that is used', async () => {
  const db = await openDb(':memory:'), f = { packageName: 'com.example.notes', track: 'beta' }, a = await addSource(db, 'google-play', f, T0), b = await addSource(db, 'google-play', f, T0), kept: number[] = []; let asked = '';
  await saveProduct(db, b, { ...P, store: 'google-play', id: 'com.example.notes' });
  const ask = api({ db, saved: async () => ctx, forget: async () => {}, attempt: async (_c, v) => ({ ctx: { now: () => T0, field: (k: string) => v[k], get: async (u: string) => { asked = u; return reply('P', 200, '{}'); } }, keep: async (id) => { kept.push(id); } }) }, () => T0);
  await ask('/api/connect', { connector: 'google-play', values: { serviceAccount: 'k', packageName: 'com.example.notes' } });
  assert.match(asked, /tracks\/beta\//); assert.deepEqual(kept, [b]); assert.notEqual(a, b);
  await db.run("INSERT INTO syncs(store, product_id, capability, tried_at, ok_at, next_at) VALUES('google-play', 'com.example.notes', 'releases', '', '', '2099')");
  await ask('/api/fields', { id: b, values: { track: 'production' } }); assert.equal((await db.all<any>('SELECT next_at n FROM syncs'))[0].n, '', 'another track is read at once');
});

test('a phone whose time is up says nothing about the keys', async () => {
  const db = await openDb(':memory:'); await addSource(db, 'google-play', { packageName: 'x' }, T0);
  await assert.rejects(live({ db, attempt: null as never, forget: async () => {}, saved: async () => { throw new Error('the time is up'); } }), /time is up/); assert.equal(await count(db, 'syncs'), 0);
});

test('the store is left alone for as long as it asked, whoever presses refresh', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0); let asked = 0, now = T0;
  const go = (force = false) => sync(db, [{ id, connector: conn(() => [], { products: async () => { asked++; throw new ConnectorError('quota', 'slow down', 3600); } }), ctx }], () => now, force);
  await go(); now = later(0.5); await go(); const r = await go(true); assert.equal(asked, 1); assert.equal(r.trouble[0].trouble, 'quota', 'and it is said');
  now = later(1.1); await go(); assert.equal(asked, 2);
});

test('something the store does not know is a failure, an empty field is not', async () => {
  assert.throws(() => ensure(reply('A', 404, ''), 'Versions'), (e: ConnectorError) => e.trouble === 'absent');
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0);
  await sync(db, [{ id, connector: conn((c) => { throw new ConnectorError(c === 'installs' ? 'missing' : 'absent', 'x'); }), ctx }], () => T0);
  assert.equal((await db.all<any>("SELECT count(*) n FROM syncs WHERE trouble = 'absent'"))[0].n, 2);
});

test('only what a day grew by is new', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0); await saveProduct(db, id, P); await look(db, T0); await saveRows(db, [m('2026-12-20', 10, 'US')], T0);
  await look(db, later(1)); await saveRows(db, [m('2026-12-20', 11, 'TR')], later(2), undefined, true);
  assert.deepEqual(since(await board(db, later(2)), null)!.downloads.map((x) => x.value), [1]);
  await saveRows(db, [m('2026-12-20', 12, 'TR')], later(3), undefined, true); assert.deepEqual(since(await board(db, later(3)), null)!.downloads.map((x) => x.value), [2], 'the same country can grow too');
});

test('nothing given is not zero, a day in between without a line is', () => {
  const b = B([...run('s', '2026-12-28', 30, 10), ...run('g', '2026-12-15', 10, 4)]), g = period(b, 1, 7, 'g')!; assert.deepEqual([g.total, g.average, g.earlier], [null, null, null]);
  assert.equal(period(B(run('s', '2026-12-28', 2, 10)), 1, 7)!.average, 10, 'the days before the first one do not count');
  const head = 'Date,Package Name,Country,Daily Device Installs,Daily User Installs\n', all = [...parseInstalls(`${head}2026-11-28,x,TR,1,1`, 'x', ''), ...parseInstalls(`${head}2026-12-01,x,TR,1,1\n2026-12-03,x,TR,2,2`, 'x', '')];
  const days = (since: string, ...months: string[]) => zeros(all, 'x', since, new Set(months)).map((x) => `${x.day.slice(5)}=${x.value}`).sort().join(' ');
  assert.equal(days('2026-11-29', '2026-11', '2026-12'), '11-29=0 11-30=0 12-01=1 12-02=0 12-03=2', 'the days between two files too'); assert.equal(days('2026-11-29', '2026-12'), '12-01=1 12-02=0 12-03=2', 'a file that is not there says nothing');
});

test('the card of a version from last winter has its numbers', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0); await saveProduct(db, id, P);
  await saveRows(db, [rel('2.0', 'replaced'), ...run('s', '2026-01-28', 28, 5)], T0); await saveReleased(db, 'user', 's', '1', '2.0', '2026-01-15');
  const b = await board(db, T0), c = card(b, lines(b, null)[0]); assert.deepEqual([c.n, c.after, c.before], [7, 35, 35]);
});

test('a page without a version name is only believed right after the versions were read, and not for testers', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0); let down = false, now = T0;
  const c = conn((x) => { if (down && x === 'releases') throw new ConnectorError('network', 'x'); return x === 'releases' ? [rel('1.0', 'live')] : []; }, { page: async () => ({ releasedAt: down ? '2026-12-26' : '2026-12-01' }) }), go = () => sync(db, [{ id, connector: c, ctx }], () => now, true);
  await go(); down = true; now = later(30); await go(); assert.equal((await db.all<any>('SELECT released_at at FROM releases'))[0].at, '2026-12-01');
  const html = 'Updated on</div><div class="x">Dec 26, 2026</div>', at = (track: string) => googlePlay.page!({ field: () => track, get: async () => reply('P', 200, html) } as unknown as Context, P);
  assert.equal((await at('')).releasedAt, '2026-12-26'); assert.equal((await at('beta')).releasedAt, undefined);
});

test('a new review is not an edit of one that went long ago', async () => {
  const db = await openDb(':memory:'), rv = (id: string, body: string): Row => ({ type: 'review', store: 's', productId: '1', id, rating: 3, body, author: 'x', place: 'TR', at: T0.toISOString() }), all = { store: 's', id: '1' };
  await saveRows(db, [rv('a', 'one')], T0, all); await saveRows(db, [], later(1), all); await saveRows(db, [rv('b', 'two')], later(2), all); assert.equal(await count(db, 'review_changes'), 0);
  await saveRows(db, [rv('c', 'three'), rv('d', 'four')], later(3), all); assert.equal(await count(db, 'review_changes'), 1, 'one that went explains one that came');
});

test('two looks at the same moment make one app', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0); await Promise.all([saveProduct(db, id, P), saveProduct(db, id, P)]);
  assert.deepEqual([await count(db, 'apps'), await count(db, 'products')], [1, 1]); await moveProduct(db, 's', '1', null); assert.deepEqual([await count(db, 'apps'), (await listProducts(db))[0].name], [1, 'Notes']);
  await setSourceNote(db, id, { seen: 'x' }); await removeSource(db, id); assert.equal(await note(db, `source.${id}`), null);
});

test('an answer that was on its way through two owners, or an old key, is not believed', async () => {
  const { db, a, b } = await pair(); await saveProduct(db, a, P); await saveProduct(db, b, P);
  const mine = async () => (await listProducts(db))[0], then = await mine();
  await passOn(db, b, [P]); assert.equal((await mine()).sourceId, a); await saveProduct(db, b, P); assert.equal((await mine()).sourceId, b);
  await assert.rejects(saveRows(ofApp(db, b, then), [m('2026-12-20', 3)], T0), stopped); await saveRows(ofApp(db, b, await mine()), [m('2026-12-20', 10)], T0); assert.equal(await count(db, 'metrics'), 1);
  // One that does not read the app has no say in when it is read.
  await db.run("INSERT INTO syncs(store, product_id, capability, tried_at, next_at, trouble) VALUES('s', '1', 'reviews', '', '2099', 'quota')"); await passOn(db, a, [P]);
  assert.equal((await db.all<any>('SELECT next_at n FROM syncs'))[0].n, '2099');
});

test('an app found by another connection at the very moment one goes is not lost', async () => {
  const { db, a, b, owner } = await pair(); await saveProduct(db, b, P); await saveRows(db, [m('2026-12-20', 5)], T0);
  const slow: Db = { ...db, run: db.run, all: db.all, batch: async (list) => { await saveProduct(db, a, P); await db.batch(list); } };
  await removeSource(slow, b); assert.equal(await owner(), a); assert.equal(await count(db, 'metrics'), 1);
});

test('a key that may not read something hands the app to one that may, and does not take it back', async () => {
  const { db, a, b, owner } = await pair(); let now = T0, reviews = 0;
  const go = () => sync(db, [{ id: a, connector: conn((c) => { if (c === 'reviews') reviews++; return []; }), ctx }, { id: b, connector: conn((c) => { if (c === 'reviews') throw new ConnectorError('permission', 'no'); return []; }), ctx }], () => now);
  await go(); assert.equal(await owner(), a); now = later(1); await go(); now = later(30); await go(); assert.equal(await owner(), a); assert.ok(reviews >= 2);
  assert.ok(!(await db.all<any>('SELECT trouble FROM syncs')).some((x) => x.trouble));
});

test('no report is not a report of zero', async () => {
  const db = await openDb(':memory:'); await saveRows(db, [m('2026-12-10', 10), m('2026-12-10', 5, '', { name: 'version.update', dims: { version: '1' } })], T0, undefined, true);
  await saveRows(db, [m('2026-12-10', 0, '', { dims: undefined, complete: false }), m('2026-12-11', 0, '', { dims: undefined, complete: false })], later(1), undefined, true);
  assert.deepEqual((await db.all<any>('SELECT day, sum(value) v FROM metrics GROUP BY day')).map((x) => [x.day, x.v]), [['2026-12-10', 15], ['2026-12-11', 0]]);
});

test('down and up again is nothing new, and two reads at once count once', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0); await saveProduct(db, id, P); await look(db, T0); await saveRows(db, [m('2026-12-20', 10)], T0, undefined, true); await look(db, later(1));
  const news_ = async () => since(await board(db, later(5)), null)!.downloads.map((x) => x.value), save = (n: number, h: number) => saveRows(db, [m('2026-12-20', n)], later(h), undefined, true);
  await save(8, 2); await save(10, 3); assert.deepEqual(await news_(), []);
  await Promise.all([save(11, 4), save(11, 4)]); assert.deepEqual(await news_(), [1]); assert.equal(await count(db, "arrivals WHERE at = '~'"), 0);
});

test('two apps of one account ask for each report once', async () => {
  const asked: string[] = [], tsv = 'Apple Identifier\tProduct Type Identifier\tUnits\tCountry Code\tVersion\n1\t1F\t2\tTR\t1.0';
  const x = { now: () => T0, field: () => '8', get: async (_u: string, q: Record<string, string>) => { asked.push(q['filter[reportDate]']); return reply('A', 200, tsv); } } as unknown as Context;
  for (const id of ['1', '2']) await appStore.read(x, 'installs', { ...P, id }, '2026-12-15'); assert.equal(asked.length, new Set(asked).size); assert.equal(asked.length, 10);
});

test('an app that came later has its own average, and no downloads before it was there', () => {
  const two = { products: [{ ...P, sourceId: 1, appId: 1 }, { ...P, id: '2', sourceId: 1, appId: 2 }] } as Partial<Board>, w = period(B([...run('s', '2026-12-28', 14, 1), ...run('s', '2026-12-28', 2, 10, { productId: '2' })], two), null, 7)!;
  assert.equal(w.average, 11); assert.equal(w.earlier, 7);
  // The store was asked for older days and had none: before that there was nothing.
  const b = B(run('s', '2026-12-28', 10, 2)); assert.equal(period(b, 1, 7)!.earlier, null); b.products[0].asked = '2026-06-18'; assert.deepEqual([period(b, 1, 7)!.earlier, period(b, 1, 30)!.average], [6, 2]);
});

test('countries of an app that has been quiet for a year are still there', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0); await saveProduct(db, id, P); await saveRows(db, run('s', '2025-11-30', 30, 2), T0);
  const b = await board(db, T0), w = period(b, 1, 7)!; assert.equal(countries(b, 1, w.days)[0].value, w.total);
});

test('days that have not been yet go when the clock is right again, and a wait from then does not count', async () => {
  const { db, a } = await pair(); await saveProduct(db, a, P); await saveRows(db, [m('2027-01-20', 0), m('2026-12-20', 4)], later(24 * 30)); await look(db, later(24 * 30)); await look(db, T0);
  assert.deepEqual((await db.all<any>('SELECT day FROM metrics')).map((x) => x.day), ['2026-12-20']);
  await setSourceNote(db, a, { trouble: 'network', fails: 9, next: later(24 * 30).toISOString() }); let asked = 0;
  await sync(db, [{ id: a, connector: conn(() => [], { products: async () => { asked++; return [P]; } }), ctx }], () => T0); assert.equal(asked, 1);
});

test('the store page is looked at although the versions cannot be read, and a wait the store asked for holds for refresh too', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0); let now = T0, pages = 0, reads = 0;
  const c = conn((x) => { if (x === 'releases') { reads++; throw new ConnectorError('network', 'x', 3600); } return []; }, { page: async () => { pages++; return {}; } }), go = (force = false) => sync(db, [{ id, connector: c, ctx }], () => now, force);
  await go(); now = later(0.5); const r = await go(true); assert.equal(reads, 1); assert.equal(r.trouble[0].trouble, 'network'); now = later(26); await go(); assert.equal(pages, 3);
});

test('a file from the Mac: what is saved was tried, a closed window starts again, every failure keeps its name', async () => {
  const db = await openDb(':memory:'), tried: (string | undefined)[] = []; let bad = new Set(['b', 'c']);
  const kind = { ...conn(() => []), id: 'google-play', name: 'Play', fields: googlePlay.fields };
  const one = (name: string) => { const fields: Record<string, string> = { packageName: name }; return { connector: { ...kind, read: async () => { tried.push(fields.track); if (bad.has(name)) throw new ConnectorError('network', name); return []; } }, fields, ctx, keep: async () => {} }; };
  await addSource(db, 'google-play', { packageName: 'a', track: 'beta' }, T0);
  const ask = api({ db, saved: async () => ctx, attempt: null as never, forget: async () => {}, handIn: async () => ['a', 'b', 'c'].map(one), handDone: async () => {} }, () => T0), go = () => ask('/api/hand-in', { code: 'c' });
  assert.equal((await go()).kept, 1); assert.equal(tried[0], 'beta'); assert.deepEqual((await go()).failed.map((x: any) => x.which), ['b', 'c'], 'nothing new, but both are named');
  await ask('/api/hand-done', {}); bad = new Set(); assert.equal((await go()).kept, 3);
});

test('the whole life of an app is here: its first download, every step, and none of it is news', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0); let now = T0, since_ = ''; const made = '2026-09-10T10:00:00Z';
  const days = (from: string) => run('s', '2026-12-24', 190, 0).map((x) => ({ ...x, value: x.day < '2026-09-21' ? 0 : 1, dims: { country: x.day < '2026-12-20' ? 'TR' : 'JP' } })).filter((x) => x.day >= from);
  const c = (revision: number) => ({ ...conn(() => []), revision, read: async (_x: Context, cap: Capability, _p: Product, from: string): Promise<Row[]> => { if (cap === 'installs') { since_ = from; return days(from); } return cap === 'releases' ? [rel('1.0', 'live', { createdAt: made })] : []; } }), go = (revision = 0) => sync(db, [{ id, connector: c(revision), ctx }], () => now);
  await look(db, T0); await go(); assert.equal(since_, '2026-06-18'); now = later(24); await look(db, now);
  const b = await board(db, now), all = moments(b).map((x) => [x.kind, 'count' in x ? x.count : 'country' in x ? x.country : '', x.day]);
  assert.deepEqual(all.filter((x) => x[0] !== 'week'), [['place', 'JP', '2026-12-20'], ['total', 50, '2026-11-09'], ['total', 25, '2026-10-15'], ['total', 10, '2026-09-30'], ['place', 'TR', '2026-09-21'], ['first', '', '2026-09-21']]);
  assert.deepEqual([since(b, null)!.downloads, since(b, null)!.moments], [[], []], 'history that is only read now is not new'); assert.ok(complete(b, b.products[0]));
  const burst = B([m('2026-12-01', 0), m('2026-12-02', 30)]); burst.products[0].asked = '2026-06-18'; assert.deepEqual(moments(burst).map((x) => ('count' in x ? x.count : x.kind)), [25, 10, 'first'], 'on one day the biggest is on top');
  // Going back once more brings no news either.
  await go(1); assert.deepEqual(since(await board(db, now), null)!.downloads, []); assert.deepEqual(news(b, await board(db, now)), []);
  await db.run("UPDATE releases SET created_at = '2024-01-01T00:00:00Z'"); const old = await board(db, now); assert.ok(!complete(old, old.products[0])); assert.ok(!moments(old).some((x) => x.kind === 'first'), 'an app from years ago had its first one long before');
});
