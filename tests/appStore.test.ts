import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';
import { appStore, parseSales } from '../src/connectors/appStore.ts';
import { check } from '../src/core/check.ts';
import type { Product } from '../src/core/types.ts';
import { fake } from './helpers.ts';

const P: Product = { store: 'app-store', id: '100', name: 'Notes', platform: 'ios' };
const v = (id: string, version: string, state: string, day: string, extra = {}) => ({ id, attributes: { versionString: version, appVersionState: state, createdDate: `2026-12-${day}T10:00:00-08:00`, platform: 'IOS', ...extra }, relationships: { appStoreVersionPhasedRelease: { data: { type: 'x', id: `p${id}` } } } });
const versions = (data: unknown[], included: unknown[] = []) => ({ '/v1/apps/100/appStoreVersions': { data, included } });

test('versions: states in our words, only the newest live one is in the store', async () => {
  const { ctx } = fake(appStore, {}, versions([v('1', '3.0', 'READY_FOR_DISTRIBUTION', '01'), v('2', '3.1', 'READY_FOR_DISTRIBUTION', '10'), v('3', '3.2', 'WAITING_FOR_REVIEW', '20'), v('4', '3.3', 'SOMETHING_NEW', '21')]));
  const r = await appStore.read(ctx, 'releases', P, '2026-01-01');
  assert.deepEqual(r.map((x) => x.type === 'release' && [x.version, x.state, x.rollout]), [['3.0', 'replaced', undefined], ['3.1', 'live', 100], ['3.2', 'submitted', undefined], ['3.3', 'unknown', undefined]]);
});

test('versions: a Mac version does not replace the iPhone one', async () => {
  const { ctx } = fake(appStore, {}, versions([v('1', '3.0', 'READY_FOR_DISTRIBUTION', '01'), v('2', '1.0', 'READY_FOR_DISTRIBUTION', '10', { platform: 'MAC_OS' })]));
  assert.deepEqual((await appStore.read(ctx, 'releases', P, '')).map((x) => x.type === 'release' && x.state), ['live', 'live']);
});

test('versions: phased release shows the share of users, a paused one is halted', async () => {
  for (const [state, day, want, share] of [['ACTIVE', 3, 'rolling_out', 5], ['PAUSED', 5, 'halted', 20], ['COMPLETE', 7, 'live', 100]] as const) {
    const { ctx } = fake(appStore, {}, versions([v('1', '3.1', 'READY_FOR_DISTRIBUTION', '10')], [{ id: 'p1', attributes: { phasedReleaseState: state, currentDayNumber: day } }]));
    const [r] = await appStore.read(ctx, 'releases', P, '');
    assert.ok(r.type === 'release'); assert.deepEqual([r.state, r.rollout], [want, share]);
  }
});

test('reviews: pages until the start day, keeps the reply', async () => {
  const rv = (id: string, day: string, res?: string) => ({ id, attributes: { rating: 4, title: 'Nice', body: 'Good', createdDate: `2026-12-${day}T10:00:00-08:00`, territory: 'TUR', reviewerNickname: 'a' }, relationships: { response: { data: res ? { id: res } : null } } });
  const { ctx, calls } = fake(appStore, {}, {
    '/v1/apps/100/customerReviews?cursor=2': { data: [rv('3', '05'), rv('4', '01')] },
    '/v1/apps/100/customerReviews': { data: [rv('1', '20', 'r1'), rv('2', '10')], included: [{ id: 'r1', attributes: { responseBody: 'Thanks', lastModifiedDate: '2026-12-21T00:00:00Z' } }], links: { next: 'https://api.appstoreconnect.apple.com/v1/apps/100/customerReviews?cursor=2' } },
  });
  const r = await appStore.read(ctx, 'reviews', P, '2026-12-03');
  assert.deepEqual(r.map((x) => x.type === 'review' && [x.id, x.reply?.body]), [['1', 'Thanks'], ['2', undefined], ['3', undefined]]); assert.equal(calls.length, 2);
});

const SALES = ['Provider\tProduct Type Identifier\tUnits\tCountry Code\tApple Identifier\tVersion', 'X\t1F\t5\tUS\t100\t2.0', 'X\t1F\t2\tTR\t100\t2.0', 'X\t1F\t1\tUS\t100\t1.9', 'X\t3F\t4\tUS\t100\t2.0', 'X\t7F\t90\tUS\t100\t2.0', 'X\tIAY\t3\tUS\t555\t ', 'X\t1F\t9\tUS\t200\t1.0'].join('\n');
test('downloads: first and repeat apart; updates, purchases and other apps are left out', () => {
  const all = parseSales(SALES, '100', '2026-12-24');
  assert.deepEqual(all.filter((m) => m.name.startsWith('version.')).map((m) => [m.name, m.dims?.version, m.value]), [['version.first', '2.0', 7], ['version.first', '1.9', 1], ['version.update', '2.0', 90]]);
  assert.deepEqual(all.filter((m) => m.name.startsWith('installs.')).map((m) => [m.name, m.dims?.country, m.value]), [['installs.first', 'US', 6], ['installs.first', 'TR', 2], ['installs.repeat', 'US', 4]]);
  assert.throws(() => parseSales('a\tb\n1\t2', '100', '2026-12-24'), /columns changed/);
});

test('downloads: a gzip file per day, a missing day is skipped and today is never asked', async () => {
  const q = (d: string) => '/v1/salesReports?' + new URLSearchParams({ 'filter[frequency]': 'DAILY', 'filter[reportType]': 'SALES', 'filter[reportSubType]': 'SUMMARY', 'filter[vendorNumber]': '8', 'filter[reportDate]': d });
  const { ctx, calls } = fake(appStore, { vendorNumber: '8' }, { [q('2026-12-22')]: new Uint8Array(gzipSync(SALES)) });
  const r = await appStore.read(ctx, 'installs', P, '2026-12-22');
  assert.equal(r.filter((x) => x.type === 'metric' && x.name.startsWith('installs.')).length, 3); assert.deepEqual(calls.map((u) => u.searchParams.get('filter[reportDate]')), ['2026-12-22', '2026-12-23', '2026-12-24']);
});

test('check: says which permission is missing and does not stop at the first one', async () => {
  const { ctx } = fake(appStore, {}, { ...versions([]), '/v1/apps/100/customerReviews': 403 });
  assert.deepEqual((await check(appStore, ctx, P)).map((c) => [c.capability, c.ok, c.trouble]), [['releases', true, undefined], ['reviews', false, 'permission'], ['installs', false, 'missing']]);
});
