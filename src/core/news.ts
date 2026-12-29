// What happened since the last look, worth a notification. Pure: two boards in, a short list out.
import type { Board } from './views.ts';
import type { ReleaseState, Review } from './types.ts';

export type News =
  | { kind: 'state'; app: string; store: string; version: string; state: ReleaseState }
  | { kind: 'review'; app: string; store: string; review: Review }
  | { kind: 'reviews'; app: string; count: number; worst: number };

const TOLD: ReleaseState[] = ['in_review', 'rejected', 'approved', 'live', 'rolling_out', 'halted'];

export function news(before: Board, after: Board): News[] {
  const out: News[] = [], name = (store: string, id: string) => { const p = after.products.find((x) => x.store === store && x.id === id); return after.apps.find((a) => a.id === p?.appId)?.name; };
  const seen = new Set(before.steps.map((s) => [s.store, s.productId, s.platform, s.version, s.state, s.at].join('\n')));
  for (const s of after.steps) {
    const app = name(s.store, s.productId);
    if (app && TOLD.includes(s.state) && !seen.has([s.store, s.productId, s.platform, s.version, s.state, s.at].join('\n'))) out.push({ kind: 'state', app, store: s.store, version: s.version, state: s.state });
  }
  // The first read of a store brings old reviews, they are not news.
  const read = new Set(before.syncs.filter((s) => s.capability === 'reviews' && s.okAt).map((s) => `${s.store}\n${s.productId}`)), old = new Set(before.reviews.map((r) => `${r.store}\n${r.id}`));
  for (const a of after.apps) {
    const fresh = after.reviews.filter((r) => read.has(`${r.store}\n${r.productId}`) && !old.has(`${r.store}\n${r.id}`) && after.products.some((p) => p.appId === a.id && p.store === r.store && p.id === r.productId));
    if (fresh.length > 2) out.push({ kind: 'reviews', app: a.name, count: fresh.length, worst: Math.min(...fresh.map((r) => r.rating)) });
    else for (const review of fresh) out.push({ kind: 'review', app: a.name, store: review.store, review });
  }
  return out;
}
