import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CONNECTORS } from '../src/connectors/index.ts';
import { parseInstalls } from '../src/connectors/googlePlay.ts';
import type { Release } from '../src/core/types.ts';
import { byVersion, countries, days, downloads, freshness, lines, onTheWay, period, tasks, type Board } from '../src/core/views.ts';
import { memory, nodeDesk, openDb } from '../src/desk/node.ts';
import { api } from '../src/desk/api.ts';
import { serve } from '../src/desk/server.ts';
import { addSource, listSources } from '../src/core/db.ts';
import { CONNECTOR_TR, LANGS, speaker } from '../src/window/text.ts';
import { whole } from './helpers.ts';

const NOW = '2026-12-25T09:00:00Z', prod = (store: string, id: string, appId: number) => ({ store, id, appId, sourceId: 1, name: id, platform: 'x' });
const m = (store: string, productId: string, day: string, value: number, country = 'TR', name = 'installs.first') => ({ type: 'metric' as const, store, productId, day, name, value, dims: { country }, complete: true });
const r = (store: string, productId: string, version: string, state: Release['state']) => ({ type: 'release' as const, store, productId, platform: 'x', version, state, raw: '', seenAt: NOW });
const board = (x: Partial<Board>): Board => whole({ now: NOW, apps: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }], sources: [], products: [prod('s', 'a', 1), prod('s', 'b', 2)], releases: [], steps: [], reviews: [], changes: [], history: { days: [], places: [] }, from: null, metrics: [], syncs: [], ...x });

test('a day the store has not given is empty, a day without downloads is zero', () => {
  const b = board({ metrics: [m('s', 'a', '2026-12-20', 4), m('s', 'a', '2026-12-22', 2)] });
  assert.deepEqual(downloads(b, 1, days('2026-12-24', 6))[0].values, [null, 4, 0, 2, null, null]);
});
test('an app that is slower does not hide the days of the other one, they are only not whole yet', () => {
  const b = board({ metrics: [m('s', 'a', '2026-12-20', 4), m('s', 'a', '2026-12-21', 4), m('s', 'b', '2026-12-20', 1)] });
  assert.deepEqual(downloads(b, null, days('2026-12-21', 2))[0].values, [5, 4]); assert.deepEqual(downloads(b, null, []).map((s) => [s.last, s.whole]), [['2026-12-21', '2026-12-20']]);
});
test('the stores add up, and a slower store says so', () => {
  const b = board({ products: [prod('app-store', 'a', 1), prod('google-play', 'g', 1)], metrics: [m('app-store', 'a', '2026-12-14', 10), m('app-store', 'a', '2026-12-25', 91), m('app-store', 'a', '2026-12-26', 3), m('app-store', 'a', '2026-12-27', 3), m('google-play', 'g', '2026-12-14', 1), m('google-play', 'g', '2026-12-25', 5)] });
  const all = period(b, 1, 7)!, apple = period(b, 1, 7, 'app-store')!, play = period(b, 1, 7, 'google-play')!;
  assert.deepEqual([all.total, apple.total, play.total], [102, 97, 5]); assert.equal(all.total, apple.total! + play.total!);
  assert.deepEqual([all.days, play.days], [apple.days, apple.days]); assert.deepEqual([all.last, all.late], ['2026-12-27', [{ store: 'google-play', last: '2026-12-25' }]]); assert.deepEqual([play.last, play.late], ['2026-12-25', []]);
  // Play has given five of the seven days, so it is compared with the same five of the week before.
  assert.deepEqual([all.earlier, apple.earlier, play.earlier], [11, 10, 1]);
  assert.equal(period(b, 1, 30)!.earlier, null, 'before the first day nothing is known'); assert.equal(period(board({}), 1, 7), null);
});
test('repeat downloads are not counted, countries add up', () => {
  const b = board({ metrics: [m('s', 'a', '2026-12-20', 4), m('s', 'a', '2026-12-20', 3, 'US'), m('s', 'a', '2026-12-20', 9, 'TR', 'installs.repeat')] });
  assert.deepEqual(countries(b, 1, ['2026-12-20']), [{ country: 'TR', value: 4 }, { country: 'US', value: 3 }]);
  assert.deepEqual(downloads(b, 1, ['2026-12-20'], 'US')[0].values, [3]);
});
test('an old draft is not on its way, 2.10 is newer than 2.9', () => {
  assert.ok(byVersion('2.10.0', '2.9.1') > 0);
  const b = board({ releases: [r('s', 'a', '2.9', 'preparing'), r('s', 'a', '2.10', 'live'), r('s', 'a', '2.11', 'approved')] });
  assert.deepEqual(onTheWay(lines(b, 1)).map((l) => l.release.version), ['2.11']);
  assert.deepEqual(tasks(b, null).map((t) => t.kind), ['approved']);
});
test('a refused key is one thing to do, a missing right is one for each kind', () => {
  const s = (productId: string, capability: string, trouble: any) => ({ store: 's', productId, capability, triedAt: NOW, okAt: NOW, trouble, message: null, nextAt: NOW, fails: 1, revision: 0 }) as any;
  const all = ['a', 'b'].flatMap((p) => ['releases', 'reviews', 'installs'].map((c) => s(p, c, 'auth')));
  const one = tasks(board({ syncs: all }), null); assert.equal(one.length, 1); assert.ok(one[0].kind === 'connection' && one[0].whole);
  assert.equal(tasks(board({ syncs: [s('a', 'installs', 'permission'), s('b', 'installs', 'permission'), s('a', 'reviews', 'permission'), s('a', 'releases', null)] }), null).length, 2);
  assert.equal(freshness(board({ syncs: all }), null).broken, 1);
});
test('Play report: quoted cells, days before the asked one are left out, changed columns are said', () => {
  const csv = 'Date,Package Name,Country,Daily Device Installs,Daily User Installs\r\n2026-12-01,com.x,TR,9,8\r\n2026-12-02,com.x,"US",3,2\r\n';
  assert.deepEqual(parseInstalls(csv, 'com.x', '2026-12-02').map((x) => [x.day, x.dims?.country, x.value, x.name]), [['2026-12-02', 'US', 2, 'installs.users']]);
  assert.throws(() => parseInstalls('Date,Country\n', 'com.x', '2026-12-02'), /columns changed/);
});
test('connections from another device: tried first, kept once, a key that fails is not kept', async () => {
  const db = await openDb(':memory:'), kept: number[] = [], play = CONNECTORS.find((c) => c.id === 'google-play')!;
  let status = 200; const ctx: any = { now: () => new Date(NOW), field: (k: string) => ({ packageName: 'a.b' })[k], get: async () => ({ status, text: () => '{}', json: () => ({}) }) };
  const ask = api({ ...nodeDesk(db, memory()), handIn: async (code) => { assert.equal(code, 'X'); return [{ connector: play, fields: { packageName: 'a.b' }, ctx, keep: async (id) => { kept.push(id); } }]; } });
  assert.deepEqual(await ask('/api/hand-in', { code: 'X' }), { kept: 1, failed: [] }); assert.deepEqual(await ask('/api/hand-in', { code: 'X' }), { kept: 1, failed: [] });
  assert.equal((await listSources(db)).length, 1, 'the same connection only renews its key'); assert.deepEqual(kept, [1, 1]);
  status = 401; await assert.rejects(ask('/api/hand-in', { code: 'X' }), /not accepted/); assert.equal(kept.length, 2);
  await assert.rejects(api(nodeDesk(db, memory()))('/api/hand-over', {}), /Only a Mac/);
  // An Admin key goes to a phone only when the user insists.
  await addSource(db, 'app-store-connect', { keyId: 'K' }, new Date(NOW)); let users = 200;
  const mac = api({ ...nodeDesk(db, memory()), saved: async () => ({ ...ctx, get: async () => ({ status: users }) }) as any, handOver: async (l) => `${l.length}` });
  assert.deepEqual(await mac('/api/hand-over', {}), { strong: ['App Store Connect'] }); assert.deepEqual(await mac('/api/hand-over', { anyway: true }), { code: '2' });
  users = 403; assert.deepEqual(await mac('/api/hand-over', {}), { code: '2' });
});
test('what a key can go wrong with is said in Turkish too', () => {
  const said = (f: string) => [...readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').matchAll(/(?:ConnectorError|trouble)\("?'?(?:auth|permission)"?'?, ["']([^"']+)["']/g)].map((m) => m[1]);
  const all = new Set(['src/host/sign.ts', 'src/desk/api.ts', 'src-tauri/src/door.rs'].flatMap(said)); assert.ok(all.size >= 6);
  for (const x of all) assert.ok(CONNECTOR_TR[x], x);
});
test('every word of every connector has a Turkish line, placeholders match', () => {
  for (const c of CONNECTORS) for (const s of [...c.steps, ...c.fields.flatMap((f) => [f.label, f.help ?? f.label])]) assert.ok(CONNECTOR_TR[s], s);
  const marks = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join();
  for (const k of Object.keys(LANGS.en) as (keyof typeof LANGS.en)[]) assert.equal(marks(LANGS.tr[k]), marks(LANGS.en[k]), k);
  assert.equal(speaker('en').t('apps', { n: 1 }), '1 app'); assert.equal(speaker('en').t('apps', { n: 2 }), '2 apps'); assert.equal(speaker('tr').place('DE'), 'Almanya');
});
test('the local server answers only our own page', async () => {
  const s = serve(await openDb(':memory:'), memory(), 'T'); await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const u = `http://127.0.0.1:${(s.address() as { port: number }).port}`, code = async (p: string, o: RequestInit = {}) => (await fetch(u + p, o)).status;
  assert.equal(await code('/api/board'), 403); assert.equal(await code('/api/board', { headers: { 'x-appano': 'T' } }), 200);
  assert.equal(await code('/api/sync', { headers: { 'x-appano': 'T' } }), 405); assert.equal(await code('/desk/server.js'), 404); assert.equal(await code('/window/..%2fdesk/node.js'), 404);
  assert.match((await fetch(u)).headers.get('content-security-policy') ?? '', /default-src 'none'/);
  s.close();
});
test('a key that does not work is never saved, a secret never enters the database', async () => {
  const db = await openDb(':memory:'), ask = api(nodeDesk(db, memory())), connect = (connector: string, values: object) => ask('/api/connect', { connector, values });
  await assert.rejects(connect('app-store-connect', { privateKey: 'x', keyId: 'k', issuerId: 'i' }), /not a private key/);
  await assert.rejects(connect('app-store-connect', { privateKey: '@/etc/hosts', keyId: 'k', issuerId: 'i' }), /not a key/);
  await assert.rejects(connect('google-play', { serviceAccount: '{}' }), /Package name is empty/);
  await assert.rejects(ask('/api/nothing'), /Unknown/); await assert.rejects(ask('toString'), /Unknown/);
  assert.equal((await listSources(db)).length, 0);
  const id = await addSource(db, 'app-store-connect', { keyId: 'k' }, new Date(NOW));
  await ask('/api/fields', { id, values: { vendorNumber: ' 123 ', privateKey: 'SECRET', keyId: 'other' } });
  assert.deepEqual((await listSources(db))[0].fields, { keyId: 'k', vendorNumber: '123' });
});
