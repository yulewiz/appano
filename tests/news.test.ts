import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { news } from '../src/core/news.ts';
import type { Board } from '../src/core/views.ts';
import { MENU } from '../src/window/text.ts';
import { FILES, list, plain } from '../tools/build.ts';

const base = (): Board => ({
  now: '2026-12-29T09:00:00Z', apps: [{ id: 1, name: 'Notes' }], sources: [], releases: [], steps: [], reviews: [], changes: [], history: { days: [], places: [] }, from: null, metrics: [], arrivals: [],
  products: [{ store: 's', id: '1', name: 'Notes', platform: 'ios', sourceId: 1, appId: 1 }],
  syncs: [{ store: 's', productId: '1', capability: 'reviews', triedAt: '', okAt: '2026-12-29T08:00:00Z', trouble: null, message: null, nextAt: '', fails: 0, revision: 0 }],
});
const step = (state: any) => ({ store: 's', productId: '1', platform: 'ios', version: '2.0', state, at: '2026-12-29T09:00:00Z' }), review = (id: string, rating = 5) => ({ type: 'review' as const, store: 's', productId: '1', id, rating, body: 'x', at: '2026-12-29T09:00:00Z' });

test('a change of state is told once, a draft is not told', () => {
  const a = base(), b = { ...base(), steps: [step('approved'), step('preparing')] };
  assert.deepEqual(news(a, b), [{ kind: 'state', app: 'Notes', store: 's', version: '2.0', state: 'approved' }]); assert.deepEqual(news(b, b), []);
});
test('new reviews are told, many of them in one line, the first read of a store is quiet', () => {
  const a = base(), few = { ...base(), reviews: [review('a')] }, many = { ...base(), reviews: ['a', 'b', 'c', 'd'].map((x, i) => review(x, 5 - i)) };
  assert.deepEqual(news(a, few).map((x) => x.kind), ['review']); assert.deepEqual(news(few, many), [{ kind: 'reviews', app: 'Notes', count: 3, worst: 2 }]);
  assert.deepEqual(news({ ...a, syncs: [] }, many), []);
});
test('the desktop app carries only what a web page can run, and the native door knows every connector', () => {
  for (const f of FILES) { const js = plain(readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')); assert.doesNotMatch(js, /from 'node:|\.ts'/, f); for (const m of js.matchAll(/(?:from|import\()\s*'(\.[^']+)\.js'/g)) assert.ok(FILES.includes(new URL(`${m[1]}.ts`, `http://x/${f}`).pathname.slice(1)), `${f}: ${m[1]}`); }
  assert.equal(readFileSync(new URL('../src-tauri/connectors.json', import.meta.url), 'utf8'), list(), 'run npm run build');
});
test('every word the native menus ask for is given', () => {
  const rs = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8'), asked = [...rs.matchAll(/\bw\("(\w+)"\)|item\("\w+", "(\w+)"\)/g)].map((m) => m[1] ?? m[2]);
  assert.deepEqual([...new Set(asked)].sort(), [...MENU].sort());
});
