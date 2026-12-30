import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addSource, look, saveProduct, saveRows } from '../src/core/db.ts';
import { moments, steps } from '../src/core/firsts.ts';
import { news } from '../src/core/news.ts';
import { since } from '../src/core/since.ts';
import type { Metric, Review, Row } from '../src/core/types.ts';
import { shift, type Board } from '../src/core/views.ts';
import { board } from '../src/desk/api.ts';
import { openDb } from '../src/desk/node.ts';

const T = (h: number) => new Date(Date.parse('2026-12-25T09:00:00Z') + h * 3600_000), P = { store: 's', id: 'a' };
const m = (day: string, value: number, country = 'TR'): Metric => ({ type: 'metric', store: 's', productId: 'a', day, name: 'installs.first', value, dims: { country }, complete: true });
const rv = (id: string, rating: number, body: string, x: Partial<Review> = {}): Row => ({ type: 'review', store: 's', productId: 'a', id, rating, body, at: '2026-12-20T00:00:00Z', ...x });
const open = async () => { const db = await openDb(':memory:'), id = await addSource(db, 's', {}, T(0)); await saveProduct(db, id, { store: 's', id: 'a', name: 'Notes', platform: 'ios' }); return db; };

test('a visit ends after half an hour away, the first visit has nothing to compare with', async () => {
  const db = await open();
  assert.equal(await look(db, T(0)), null); assert.equal(await look(db, T(0.2)), null);
  assert.equal(await look(db, T(10)), T(0.2).toISOString()); assert.equal(await look(db, T(10.3)), T(0.2).toISOString(), 'still the same visit');
  assert.equal(await look(db, T(20)), T(10.3).toISOString());
});
test('late downloads come with the days they belong to; what was here before the look is not news', async () => {
  const db = await open(); await saveRows(db, [m('2026-12-22', 9)], T(0)); await look(db, T(1)); await look(db, T(10));
  await saveRows(db, [m('2026-12-22', 9), m('2026-12-23', 2), m('2026-12-23', 1, 'US'), m('2026-12-24', 4)], T(9));
  const b = await board(db, T(10)), s = since(b, null)!;
  assert.deepEqual(s.downloads, [{ appId: 1, store: 's', value: 7, first: '2026-12-23', last: '2026-12-24' }]); assert.equal(since({ ...b, from: null }, null), null);
});
test('a review that changed keeps its old words and stars, also when the store gives it a new number; one that is gone is not waiting any more', async () => {
  const db = await open(), all = (rows: Row[], h: number) => saveRows(db, rows, T(h), P);
  await all([rv('1', 1, 'Crashes'), rv('2', 5, 'Good', { author: 'ada', place: 'TR' }), rv('3', 4, 'Fine')], 0); await look(db, T(1)); await look(db, T(10));
  await all([rv('1', 5, 'Fixed, thank you'), rv('9', 2, 'Got worse', { author: 'ada', place: 'TR' })], 9);
  const b = await board(db, T(10)), s = since(b, null)!;
  assert.deepEqual(b.reviews.map((r) => r.id).sort(), ['1', '9'], 'taken down by its writer');
  assert.deepEqual(s.changed.map((c) => [c.review.id, c.was.rating, c.was.body, c.review.rating]), [['1', 1, 'Crashes', 5], ['9', 5, 'Good', 2]]); assert.equal(s.reviews.length, 0, 'a changed review is not a new one');
  await all([rv('1', 5, 'Fixed, thank you'), rv('9', 2, 'Got worse', { author: 'ada', place: 'TR' })], 11); assert.equal((await board(db, T(11))).changes.length, 2, 'told once');
  await saveRows(db, [rv('3', 4, 'Fine')], T(12)); assert.equal((await board(db, T(12))).reviews.length, 3, 'it came back');
  await saveRows(db, [rv('5', 4, 'x')], T(13)); assert.equal((await board(db, T(13))).reviews.length, 4, 'a store that gives only the newest ones hides nothing');
});
test('firsts: countries after two weeks, round numbers, only the newest record', () => {
  const day = (n: number) => shift('2026-11-02', n), values = [...Array(28)].map((_, i) => (i === 20 ? 12 : i === 26 ? 15 : 2));
  const b = { products: [{ store: 's', id: 'a', name: 'N', platform: 'ios', sourceId: 1, appId: 1 }], reviews: [rv('1', 5, 'x', { place: 'TR', at: '2026-11-03T00:00:00Z' }), rv('2', 5, 'x', { place: 'US', at: '2026-11-04T00:00:00Z' })],
    history: { days: values.map((value, i) => ({ store: 's', productId: 'a', day: day(i), value, seenAt: null })), places: [{ store: 's', productId: 'a', country: 'TR', day: day(3) }, { store: 's', productId: 'a', country: 'VN', day: day(16) }] } } as unknown as Board;
  const list = moments(b).map((x) => [x.kind, 'country' in x ? x.country : 'count' in x ? x.count : '', x.day]);
  assert.deepEqual(list, [['day', 15, '2026-11-28'], ['week', 27, '2026-11-23'], ['total', 50, '2026-11-22'], ['place', 'VN', '2026-11-18'], ['total', 25, '2026-11-14'], ['total', 10, '2026-11-06'], ['review', 'US', '2026-11-04']]);
  assert.deepEqual(steps(1000), [10, 25, 50, 100, 250, 500, 1000]);
});
test('a first is told once, the first read of a store stays quiet, a change of a review is told', async () => {
  const db = await open(), empty = await board(db, T(0)); await saveRows(db, [...Array(20)].map((_, i) => m(shift('2026-12-01', i), 2)), T(0)); await saveRows(db, [rv('1', 1, 'x')], T(0));
  const a = await board(db, T(0)); assert.deepEqual(news(empty, a).filter((x) => x.kind === 'moment'), []);
  await saveRows(db, [m('2026-12-21', 11, 'JP'), rv('1', 4, 'x')], T(5)); const b = await board(db, T(5)), told = news(a, b);
  assert.deepEqual(told.map((x) => (x.kind === 'moment' ? x.moment.kind : x.kind)), ['changed', 'place', 'total']); assert.deepEqual(news(b, b), []);
});
