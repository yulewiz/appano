import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addSource, listProducts, listSyncs, moveProduct, removeSource, saveProduct, saveRows } from '../src/core/db.ts';
import { since, sync, wait } from '../src/core/sync.ts';
import { ConnectorError, type Capability, type Connector, type Row } from '../src/core/types.ts';
import { openDb } from '../src/desk/node.ts';

const T0 = new Date('2026-12-25T09:00:00Z');
const one = (id: string, read: (c: Capability, since: string) => Row[], capabilities: Capability[] = ['releases', 'reviews', 'installs']): Connector => ({
  id, name: id, hosts: [], auth: { type: 'none' }, fields: [], steps: [], capabilities, everyMinutes: 60, historyDays: 365,
  products: async () => [{ store: id, id: '1', name: 'Notes', platform: 'ios', bundle: 'com.example.notes' }], read: async (_x, c, _p, s) => read(c, s),
});
const rel = (state: any): Row => ({ type: 'release', store: 's', productId: '1', version: '2.0', platform: 'ios', state, raw: state });

test('a state change seen by Appano gets a time, the first visit does not', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0);
  let state = 'in_review', now = T0;
  const run = () => sync(db, [{ id, connector: one('s', (c) => (c === 'releases' ? [rel(state)] : [])), ctx: {} as any }], () => now);
  await run();
  assert.equal((await db.all('SELECT * FROM release_steps')).length, 0);
  state = 'live'; await run();
  assert.equal((await db.all('SELECT * FROM releases WHERE state = \'live\'')).length, 0, 'not asked again before its time');
  now = new Date(T0.getTime() + 61 * 60_000); await run(); await run();
  assert.deepEqual((await db.all<any>('SELECT state, at FROM release_steps')).map((x) => [x.state, x.at]), [['live', now.toISOString()]]);
});

test('a version that was renamed before it came out leaves the board, one that came out stays', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0), v = (version: string, state: any): Row => ({ ...rel(state), version } as Row);
  let rows = [v('1.0', 'live'), v('2.0', 'preparing')], now = T0;
  const run = () => sync(db, [{ id, connector: one('s', (c) => (c === 'releases' ? rows : [])), ctx: {} as any }], () => now), have = async () => (await db.all<any>('SELECT version FROM releases ORDER BY version')).map((x) => x.version);
  await run(); assert.deepEqual(await have(), ['1.0', '2.0']);
  rows = [v('2.0.0', 'submitted')]; now = new Date(T0.getTime() + 2 * 3600_000); await run();
  assert.deepEqual(await have(), ['1.0', '2.0.0']);
});

test('one broken permission does not stop the others and keeps the last good time', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0);
  let broken = false, now = T0;
  const c = one('s', (cap) => { if (broken && cap === 'reviews') throw new ConnectorError('permission', 'Reviews: no access'); return []; });
  await sync(db, [{ id, connector: c, ctx: {} as any }], () => now);
  broken = true; now = new Date(T0.getTime() + 2 * 3600_000);
  const r = await sync(db, [{ id, connector: c, ctx: {} as any }], () => now), s = Object.fromEntries((await listSyncs(db)).map((x) => [x.capability, x]));
  assert.deepEqual(r.trouble.map((x) => x.capability), ['reviews']);
  assert.equal(s.reviews.okAt, T0.toISOString()); assert.equal(s.installs.okAt, now.toISOString());
  assert.equal(s.reviews.nextAt, new Date(now.getTime() + 3 * 3600_000).toISOString(), 'a new right may take hours, so it is tried again');
  assert.deepEqual([1, 3, 4, 30].map((n) => wait('auth', n) / 3_600_000), [1, 1, 24, 24], 'one no is not the end, after some the user has to fix it');
});

test('waiting grows after network trouble, and the store decides when it says so', () => {
  assert.deepEqual([1, 2, 3, 20].map((n) => wait('network', n) / 60_000), [5, 10, 20, 360]);
  assert.equal(wait('quota', 1, 90), 90_000);
});

test('downloads are asked from three days back, the first time two times 90 days', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0), c = one('s', () => []);
  await saveProduct(db, id, { store: 's', id: '1', name: 'Notes', platform: 'ios' });
  assert.equal(await since(db, 's', '1', 'installs', c, T0), '2026-06-18');
  await saveRows(db, [{ type: 'metric', store: 's', productId: '1', day: '2026-12-20', name: 'installs.first', value: 3, dims: { country: 'TR' }, complete: true }], T0);
  assert.equal(await since(db, 's', '1', 'installs', c, T0), '2026-12-17');
});

test('the same bundle in two stores is one app, the user can take it apart, removing a source removes its rows', async () => {
  const db = await openDb(':memory:'), a = await addSource(db, 'play', {}, T0), b = await addSource(db, 'ios', {}, T0);
  await saveProduct(db, a, { store: 'play', id: 'com.example.notes', name: 'com.example.notes', platform: 'android', bundle: 'com.example.notes' });
  await saveProduct(db, b, { store: 'ios', id: '7', name: 'Notes', platform: 'ios', bundle: 'com.example.notes' });
  assert.deepEqual((await db.all<any>('SELECT name FROM apps')).map((x) => x.name), ['Notes']);
  await moveProduct(db, 'ios', '7', null);
  assert.equal(new Set((await listProducts(db)).map((p) => p.appId)).size, 2);
  await saveRows(db, [{ type: 'review', store: 'ios', productId: '7', id: 'r', rating: 5, body: 'x', at: T0.toISOString() }], T0);
  await removeSource(db, b);
  assert.equal((await db.all('SELECT * FROM reviews')).length, 0); assert.equal((await db.all('SELECT * FROM apps')).length, 1);
});

test('a half written batch is rolled back', async () => {
  const db = await openDb(':memory:');
  await assert.rejects(saveRows(db, [rel('live'), { type: 'review', store: 's', productId: '1', id: 'x', rating: null as any, body: '', at: '' }], T0));
  assert.equal((await db.all('SELECT * FROM releases')).length, 0);
});

test('a review that changes is updated, what the store leaves out is kept', async () => {
  const db = await openDb(':memory:'), rv = (x: object): Row => ({ type: 'review', store: 's', productId: '1', id: 'r', rating: 5, body: 'x', at: T0.toISOString(), ...x });
  await saveRows(db, [rv({ place: 'TUR', author: 'a' })], T0); await saveRows(db, [rv({ place: 'TR', rating: 4, reply: { body: 'Thanks' } })], T0);
  assert.deepEqual((await db.all<any>('SELECT place, author, rating, reply FROM reviews')).map((x) => ({ ...x })), [{ place: 'TR', author: 'a', rating: 4, reply: 'Thanks' }]);
});

test('the store page is asked once a day, kept when the store does not answer, never a trouble', async () => {
  const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T0); let now = T0, asked = 0, url = 'https://x/1';
  const c = { ...one('s', () => []), page: async () => { asked++; if (url === 'down') throw new ConnectorError('network', 'x'); return { icon: url }; } }, ctx = { get: async (u: string) => ({ status: 200, text: () => `data:image/png;base64,${u.at(-1)}`, json: () => null }) } as any, run = () => sync(db, [{ id, connector: c, ctx }], () => now), seen = async () => (await db.all<any>('SELECT data FROM icons'))[0].data;
  await run(); assert.equal(await seen(), 'data:image/png;base64,1');
  await db.run('DELETE FROM icons'); await run(); assert.equal(asked, 2, 'a missing icon does not wait for the next round'); asked = 1;
  now = new Date(T0.getTime() + 2 * 3600_000); url = 'https://x/2'; await run(); assert.equal(asked, 1);
  now = new Date(T0.getTime() + 25 * 3600_000); await run(); assert.equal(await seen(), 'data:image/png;base64,2');
  now = new Date(T0.getTime() + 50 * 3600_000); url = 'down'; assert.deepEqual((await run()).trouble, []); assert.equal(await seen(), 'data:image/png;base64,2'); assert.equal(asked, 3);
});
