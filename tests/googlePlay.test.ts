import assert from 'node:assert/strict';
import { test } from 'node:test';
import { googlePlay, versionOf } from '../src/connectors/googlePlay.ts';
import type { Product } from '../src/core/types.ts';
import { fake } from './helpers.ts';

const P: Product = { store: 'google-play', id: 'com.example.notes', name: 'Notes', platform: 'android' }, A = '/androidpublisher/v3/applications/com.example.notes';

test('versions: name without the version code, states in our words', async () => {
  const s = (n: string, x: string) => ({ releaseName: n, releaseLifecycleState: `RELEASE_LIFECYCLE_STATE_${x}` });
  const { ctx } = fake(googlePlay, {}, { [`${A}/tracks/production/releases`]: { releases: [s('9 (3.3)', 'QUEUED'), s('8 (3.2)', 'APPROVED_NOT_PUBLISHED'), s('7 (3.1)', 'PUBLISHED'), s('Winter', 'NOT_APPROVED'), s('x', 'LATER')] } });
  assert.deepEqual((await googlePlay.read(ctx, 'releases', P, '')).map((r) => r.type === 'release' && [r.version, r.state]), [['3.3', 'submitted'], ['3.2', 'approved'], ['3.1', 'live'], ['Winter', 'rejected'], ['x', 'unknown']]);
  assert.equal(versionOf('12 (2.0 (beta))'), '2.0 (beta)');
});

test('versions: the chosen track, written safely into the address', async () => {
  const { ctx, calls } = fake(googlePlay, { track: '../reviews' }, {});
  await assert.rejects(googlePlay.read(ctx, 'releases', P, ''), /not found/); assert.equal(calls[0].pathname, `${A}/tracks/..%2Freviews/releases`);
});

test('reviews: pages, replies, old titles and the start day', async () => {
  const at = (d: string) => ({ seconds: String(Date.parse(`2026-12-${d}T10:00:00Z`) / 1000) }), u = (text: string, d: string) => ({ userComment: { text, starRating: 2, lastModified: at(d), reviewerLanguage: 'tr', appVersionName: '3.1' } });
  const { ctx } = fake(googlePlay, {}, {
    [`${A}/reviews?maxResults=100&token=b`]: { reviews: [{ reviewId: '3', comments: [u('old', '01')] }] },
    [`${A}/reviews`]: { reviews: [{ reviewId: '1', authorName: 'A', comments: [u('Title\tBody text', '24'), { developerComment: { text: 'Thanks', lastModified: at('25') } }] }, { reviewId: '2', comments: [u(' just text ', '23')] }], tokenPagination: { nextPageToken: 'b' } },
  });
  const r = await googlePlay.read(ctx, 'reviews', P, '2026-12-20');
  assert.deepEqual(r.map((x) => x.type === 'review' && [x.id, x.title, x.body, x.reply?.body]), [['1', 'Title', 'Body text', 'Thanks'], ['2', undefined, 'just text', undefined]]);
});
