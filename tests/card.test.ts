import assert from 'node:assert/strict';
import { test } from 'node:test';
import { card, released, releaseDays, storeDay, usualReview } from '../src/core/card.ts';
import { addSource, saveProduct, saveReleased, saveRows } from '../src/core/db.ts';
import type { Metric, Release } from '../src/core/types.ts';
import { days, lines, type Board } from '../src/core/views.ts';
import { sync } from '../src/core/sync.ts';
import { board as read } from '../src/desk/api.ts';
import { openDb } from '../src/desk/node.ts';
import { facts, notes, page } from '../src/window/card.ts';
import { speaker } from '../src/window/text.ts';
import { whole } from './helpers.ts';

const NOW = '2026-12-25T09:00:00Z', say = speaker('en');
const m = (day: string, name: string, value: number, dims: Record<string, string>): Metric => ({ type: 'metric', store: 's', productId: 'a', day, name, value, dims, complete: true });
const r = (version: string, state: Release['state'], x: object = {}) => ({ type: 'release' as const, store: 's', productId: 'a', platform: 'ios', version, state, raw: '', seenAt: NOW, ...x });
/** 2.0 comes on the 10th: 2 downloads a day before, 5 on the day, 3 a day after, given until `last`. */
const world = (last: string, x: Partial<Board> = {}): Board => whole({
  now: NOW, apps: [{ id: 1, name: 'A' }], sources: [], products: [{ store: 's', id: 'a', name: 'A', platform: 'ios', sourceId: 1, appId: 1 }], steps: [], reviews: [], changes: [], history: { days: [], places: [] }, from: null, syncs: [], releases: [r('1.0', 'replaced'), r('2.0', 'live')],
  metrics: days(last, Number(last.slice(8))).flatMap((d) => { const n = Number(d.slice(8)), v = n < 10 ? '1.0' : '2.0'; return [m(d, 'installs.first', n < 10 ? 2 : n === 10 ? 5 : 3, { country: 'TR' }), m(d, 'version.first', 1, { version: v }), ...(n >= 10 ? [m(d, 'version.update', 4, { version: '2.0' })] : [])]; }), ...x,
});
const of = (b: Board, v: string) => card(b, lines(b, 1).find((l) => l.release.version === v)!);

test('the release day: typed by the user, then the store, then seen, then the first day in the report', () => {
  const b = world('2026-12-20'), l = b.releases[1], step = { store: 's', productId: 'a', platform: 'ios', version: '2.0', state: 'live' as const, at: '2026-12-12T02:00:00Z' };
  assert.deepEqual(released(b, l), { day: '2026-12-10', at: null, by: 'report' }); assert.equal(released(b, b.releases[0]), null, 'already there on the first day: may be much older');
  assert.deepEqual(released({ ...b, steps: [step] }, l), { day: '2026-12-11', at: step.at, by: 'seen' }, 'reports are cut in Pacific time');
  assert.equal(released({ ...b, steps: [step] }, { ...l, releasedAt: '2026-12-09', releasedBy: 'store' })?.by, 'store'); assert.equal(storeDay('2026-12-28T03:29:37Z'), '2026-12-27');
  assert.deepEqual(releaseDays(b, 1).map((x) => [x.day, x.label]), [['2026-12-10', '2.0']]);
});
test('the same number of whole days on both sides, the release day itself left out', () => {
  const full = of(world('2026-12-20'), '2.0'); assert.deepEqual([full.n, full.after, full.before, full.updates, full.few], [7, 21, 14, 44, true]); assert.equal(full.daily.length, 15);
  const early = of(world('2026-12-12'), '2.0'); assert.deepEqual([early.n, early.after, early.before], [2, 6, 4]); assert.equal(early.daily.at(-1)!.value, null);
  const none = of(world('2026-12-10'), '2.0'); assert.deepEqual([none.n, none.before], [0, null]);
  assert.equal(of(world('2026-12-20'), '1.0').released, null);
});
test('what came out in the same days is said, reviews belong to the version until the next one', () => {
  const b = world('2026-12-20', { releases: [r('1.0', 'replaced'), r('2.0', 'replaced'), r('2.1', 'live', { releasedAt: '2026-12-13T12:00:00Z', releasedBy: 'store' })], reviews: ['09', '11', '14'].map((d, i) => ({ type: 'review' as const, store: 's', productId: 'a', id: d, rating: 5 - i, body: 'x', at: `2026-12-${d}T10:00:00Z` })) });
  assert.deepEqual(of(b, '2.0').near.map((x) => x.version), ['2.1']); assert.deepEqual(of(b, '2.0').reviews.map((x) => x.id), ['11']); assert.deepEqual(of(b, '2.1').reviews.map((x) => x.id), ['14']);
});
test('review time only when both ends were seen', () => {
  const s = (state: any, at: string) => ({ store: 's', productId: 'a', platform: 'ios', version: '2.0', state, at });
  assert.equal(of(world('2026-12-20', { steps: [s('submitted', '2026-12-09T00:00:00Z'), s('approved', '2026-12-09T14:00:00Z')] }), '2.0').review, 14 * 3600_000);
  assert.equal(of(world('2026-12-20', { steps: [s('live', '2026-12-10T14:00:00Z')] }), '2.0').review, null);
});
test('the usual review time needs three seen reviews and takes the middle one', () => {
  const seen = (version: string, hours: number) => [['submitted', 0], ['approved', hours]].map(([state, h]) => ({ store: 's', productId: 'a', platform: 'ios', version, state: state as Release['state'], at: new Date(Date.parse('2026-12-01T00:00:00Z') + Number(h) * 3600_000).toISOString() }));
  const b = (n: number) => world('2026-12-20', { releases: ['1.1', '1.2', '1.3', '2.0'].map((v) => r(v, 'replaced')), steps: [['1.1', 5], ['1.2', 90], ['1.3', 18]].slice(0, n).flatMap(([v, h]) => seen(v as string, h as number)) }), of2 = (x: Board) => usualReview(x, lines(x, 1).find((l) => l.release.version === '2.0')!);
  assert.equal(of2(b(2)), null); assert.deepEqual(of2(b(3)), { middle: 18 * 3600_000, of: 3 });
});
test('hidden numbers are nowhere on the card, a small difference gets no percent, store text is escaped', () => {
  const c = of(world('2026-12-20'), '2.0'), look = { app: '<b>A', store: 'S', hide: true, say };
  assert.deepEqual(facts(c, look).map((f) => f.name), ['New reviews']); assert.doesNotMatch(page(c, look).replace(/<svg.*<\/svg>/, ''), /21|44|14 in/); assert.match(page(c, look), /&#60;b&#62;A/);
  assert.deepEqual(facts(c, { ...look, hide: false }).map((f) => f.big), ['21', '44', '0']); assert.match(notes(c, look, (s) => s), /may be chance/);
  const odd = notes({ ...c, n: 7, before: 363, after: 675 }, look, (s) => s); assert.match(odd, /51\.9.*96\.4.*\+44\.5/, 'the difference of the two numbers that stand there');
  assert.deepEqual(facts({ ...c, few: false }, look)[0].big, '+50%');
});
test('the day the user typed stays, a reader that learned more goes back once', async () => {
  const T = new Date(NOW), db = await openDb(':memory:'), id = await addSource(db, 's', {}, T), asked: string[] = [];
  const c = (revision: number) => ({ id: 's', name: 's', hosts: [], auth: { type: 'none' as const }, fields: [], steps: [], capabilities: ['installs' as const], everyMinutes: 60, historyDays: 365, revision, products: async () => [{ store: 's', id: 'a', name: 'A', platform: 'ios' }], read: async (_x: any, _c: any, _p: any, since: string) => { asked.push(since); return [m('2026-12-20', 'installs.first', 1, { country: 'TR' })]; } });
  for (const v of [0, 0, 1, 1]) await sync(db, [{ id, connector: c(v), ctx: {} as any }], () => T);
  assert.deepEqual(asked, ['2026-06-18', '2026-06-18']);
  await sync(db, [{ id, connector: c(1), ctx: {} as any }], () => T, true); assert.equal(asked[2], '2026-12-17');
  await saveProduct(db, id, { store: 's', id: 'a', name: 'A', platform: 'ios' }); await saveRows(db, [{ type: 'release', store: 's', productId: 'a', version: '2.0', platform: 'ios', state: 'live', raw: '' }], T);
  const day = async () => { const x = (await read(db, T)).releases[0]; return [x.releasedAt, x.releasedBy]; };
  await saveReleased(db, 'store', 's', 'a', null, '2026-12-10'); assert.deepEqual(await day(), ['2026-12-10', 'store']);
  await saveReleased(db, 'user', 's', 'a', '2.0', '2026-12-11'); await saveReleased(db, 'store', 's', 'a', '2.0', '2026-12-10'); assert.deepEqual(await day(), ['2026-12-11', 'user']);
  await saveReleased(db, 'user', 's', 'a', '2.0', null); await saveReleased(db, 'store', 's', 'a', '2.0', '2026-12-10'); assert.deepEqual(await day(), ['2026-12-10', 'store']);
});
