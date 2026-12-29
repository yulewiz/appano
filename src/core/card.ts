// The release card: what happened around the day a version came out. Pure, like views.ts. It compares the same number of
// whole days before and after and never says that the version was the reason.
import type { ReleaseRow } from './db.ts';
import type { Review } from './types.ts';
import { byVersion, days, downloads, inStore, lines, shift, sum, type Board, type VersionLine } from './views.ts';

/** `at` is the full time when it is known. `report`: the first day the version shows up in the store's sales report. */
export interface Released { day: string; at: string | null; by: 'user' | 'store' | 'seen' | 'report' }

/** Both stores cut the days of their reports in Pacific time, so a release time has to be put on that calendar. */
export const storeDay = (at: string): string => (at.length === 10 ? at : new Date(at).toLocaleDateString('sv-SE', { timeZone: 'America/Los_Angeles' }));

export function released(b: Board, r: ReleaseRow): Released | null {
  const known = (at: string, by: Released['by']): Released => ({ day: storeDay(at), at: at.length === 10 ? null : at, by });
  if (r.releasedAt && r.releasedBy === 'user') return known(r.releasedAt, 'user');
  if (r.releasedAt) return known(r.releasedAt, 'store');
  const seen = b.steps.filter((s) => s.store === r.store && s.productId === r.productId && s.platform === r.platform && s.version === r.version && (s.state === 'live' || s.state === 'rolling_out')).map((s) => s.at).sort()[0];
  if (seen) return known(seen, 'seen');
  // A version that is already there on the first day we have may be much older: it needs an older version before it.
  const rows = b.metrics.filter((m) => m.store === r.store && m.productId === r.productId && m.name.startsWith('version.') && m.dims?.version);
  const first = rows.filter((m) => m.dims!.version === r.version).map((m) => m.day).sort()[0];
  return first && rows.some((m) => m.day < first && byVersion(m.dims!.version, r.version) < 0) ? { day: first, at: null, by: 'report' } : null;
}

/** Every version that has reached people, newest first. */
export const outNow = (all: VersionLine[]): VersionLine[] => [...inStore(all), ...all.filter((l) => l.release.state === 'replaced')];

export interface Card {
  line: VersionLine; released: Released | null;
  /** How many whole days the store has given since, 7 at most. Both sides are counted over this many days, the release day itself is left out. */
  n: number; after: number; before: number | null;
  /** 7 days before to 7 days after. `null`: not given yet. */
  daily: { day: string; value: number | null }[];
  /** Phones that moved to this version, as far as the store has told. `null`: this store does not say. */
  updates: number | null;
  reviews: Review[];
  /** Milliseconds between "submitted" and "approved", only when Appano saw both. */
  review: number | null;
  /** Other versions of the same app that came out within the compared days. */
  near: { version: string; store: string; day: string }[];
  /** So few downloads that the difference may well be chance. */
  few: boolean;
}

/** Before that moment, or before that day of the store when only the day is known. */
const earlier = (at: string, than: string): boolean => (than.length === 10 ? storeDay(at) < than : Date.parse(at) < Date.parse(than));

export function card(b: Board, line: VersionLine): Card {
  const { release: r, product, app } = line, out = released(b, r), same = (x: { store: string; productId: string }) => x.store === r.store && x.productId === r.productId;
  const steps = b.steps.filter((s) => same(s) && s.platform === r.platform && s.version === r.version), at = (...states: string[]) => steps.filter((s) => states.includes(s.state)).map((s) => s.at).sort()[0];
  const sent = at('submitted', 'in_review'), done = at('approved', 'live', 'rolling_out'), moved = b.metrics.filter((m) => same(m) && m.name === 'version.update');
  const base: Card = { line, released: out, n: 0, after: 0, before: null, daily: [], updates: moved.length ? sum(moved.filter((m) => m.dims?.version === r.version).map((m) => m.value)) : null, reviews: [], review: sent && done && done > sent ? Date.parse(done) - Date.parse(sent) : null, near: [], few: false };
  if (!out) return base;
  const span = days(shift(out.day, 7), 15), own = { ...b, products: b.products.filter((p) => p.store === product.store && p.id === product.id) }, values = downloads(own, null, span)[0]?.values ?? span.map(() => null);
  const post = values.slice(8), n = post.findIndex((v) => v === null) < 0 ? 7 : post.findIndex((v) => v === null), pre = values.slice(7 - n, 7);
  const others = outNow(lines(b, app.id)).flatMap((l) => { const d = released(b, l.release); return d ? [{ l, d }] : []; });
  // The words people wrote from this version until the next one in the same store.
  const next = others.filter(({ l, d }) => same(l.release) && l.release.platform === r.platform && byVersion(l.release.version, r.version) > 0 && d.day >= out.day).map(({ d }) => d.at ?? d.day).sort()[0], from = out.at ?? out.day;
  return {
    ...base, n, after: sum(post.slice(0, n)), before: n && pre.every((v) => v !== null) ? sum(pre) : null, daily: span.map((day, i) => ({ day, value: values[i] })),
    reviews: b.reviews.filter((x) => same(x) && !earlier(x.at, from) && (!next || earlier(x.at, next))),
    near: others.filter(({ l, d }) => Math.abs(Date.parse(d.day) - Date.parse(out.day)) <= 7 * 864e5 && l.release.version !== r.version).map(({ l, d }) => ({ version: l.release.version, store: l.release.store, day: d.day })).sort((x, y) => x.day.localeCompare(y.day)),
    few: n > 0 && (sum(post.slice(0, n)) + sum(pre)) / (2 * n) < 12,
  };
}

/** How long the reviews of the other versions of this store page took: the middle one of them, once Appano has seen three. */
export function usualReview(b: Board, line: VersionLine): { middle: number; of: number } | null {
  const took = lines(b, line.app.id).filter((l) => l.release.store === line.release.store && l.release.productId === line.release.productId && l.release.version !== line.release.version).flatMap((l) => { const r = card(b, l).review; return r === null ? [] : [r]; }).sort((x, y) => x - y);
  return took.length < 3 ? null : { middle: took[Math.floor((took.length - 1) / 2)], of: took.length };
}

/** Marks on the chart, one per version and store. */
export const releaseDays = (b: Board, appId: number | null): { day: string; label: string; store: string; line: VersionLine }[] =>
  outNow(lines(b, appId)).flatMap((line) => { const d = released(b, line.release); return d ? [{ day: d.day, label: line.release.version, store: line.release.store, line }] : []; });
