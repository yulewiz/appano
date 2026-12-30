// What happened since the last look, worth a notification. Pure: two boards in, a short list out.
import { momentKey, moments, type Moment } from './firsts.ts';
import { shift, type Board } from './views.ts';
import type { ReleaseState, Review } from './types.ts';

export type News =
  | { kind: 'state'; app: string; store: string; version: string; state: ReleaseState }
  | { kind: 'review'; app: string; store: string; review: Review }
  | { kind: 'reviews'; app: string; count: number; worst: number }
  | { kind: 'changed'; app: string; store: string; review: Review; was: number }
  | { kind: 'moment'; app: string; moment: Moment };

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
  // A store may give an edited review a new number: that is one change, not a new review as well.
  const known = new Set(before.changes.map((c) => `${c.store}\n${c.id}\n${c.at}`)), edited = new Set(after.changes.filter((c) => !known.has(`${c.store}\n${c.id}\n${c.at}`)).map((c) => `${c.store}\n${c.id}`));
  for (const a of after.apps) {
    const fresh = after.reviews.filter((r) => !edited.has(`${r.store}\n${r.id}`) && read.has(`${r.store}\n${r.productId}`) && !old.has(`${r.store}\n${r.id}`) && after.products.some((p) => p.appId === a.id && p.store === r.store && p.id === r.productId));
    if (fresh.length > 2) out.push({ kind: 'reviews', app: a.name, count: fresh.length, worst: Math.min(...fresh.map((r) => r.rating)) });
    else for (const review of fresh) out.push({ kind: 'review', app: a.name, store: review.store, review });
  }
  for (const c of after.changes) { const app = name(c.store, c.productId), review = after.reviews.find((r) => r.store === c.store && r.productId === c.productId && r.id === c.id); if (app && review && !known.has(`${c.store}\n${c.id}\n${c.at}`)) out.push({ kind: 'changed', app, store: c.store, review, was: c.rating }); }
  // Like the reviews: what the first read of a store brings is history, and so is a day long ago. The newest two are enough.
  const had = new Set(before.history.days.map((d) => `${d.store}\n${d.productId}`)), told = new Set(moments(before).map(momentKey));
  for (const m of moments(after).filter((x) => had.has(`${x.store}\n${x.productId}`) && x.kind !== 'review' && x.at && x.day > shift(after.now.slice(0, 10), -21) && !told.has(momentKey(x))).slice(0, 2)) out.push({ kind: 'moment', app: name(m.store, m.productId) ?? '', moment: m });
  return out;
}
