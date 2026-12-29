// What came to this computer since the user last looked. A download that arrives late is shown with the days it belongs to,
// never as if it happened today.
import type { ChangeRow, StepRow } from './db.ts';
import { moments, type Moment } from './firsts.ts';
import type { Review } from './types.ts';
import { DOWNLOAD, type Board } from './views.ts';

export interface Since {
  from: string;
  downloads: { appId: number; store: string; value: number; first: string; last: string }[];
  states: (StepRow & { appId: number })[];
  reviews: (Review & { appId: number })[];
  changed: { appId: number; review: Review; was: ChangeRow }[];
  moments: Moment[];
}
const TOLD = new Set(['in_review', 'rejected', 'approved', 'live', 'rolling_out', 'halted']);

export function since(b: Board, appId: number | null): Since | null {
  if (!b.from) return null;
  const from = b.from, app = (x: { store: string; productId: string }): number | null => { const p = b.products.find((y) => y.store === x.store && y.id === x.productId); return p && (appId === null || p.appId === appId) ? p.appId : null; };
  const mine = <T extends { store: string; productId: string }>(list: T[], at: (x: T) => string | null | undefined): (T & { appId: number })[] => list.flatMap((x) => { const a = app(x), t = at(x); return a !== null && t && t > from ? [{ ...x, appId: a }] : []; });
  // What each day grew by in the end: a report that went down and up again brought nothing.
  const grew = new Map<string, Board['arrivals'][number] & { appId: number }>(), by = new Map<string, Since['downloads'][number]>();
  for (const m of mine(b.arrivals.filter((x) => DOWNLOAD.has(x.name)), (x) => x.at)) { const k = [m.store, m.productId, m.day, m.name].join('\n'); grew.set(k, { ...m, value: m.value + (grew.get(k)?.value ?? 0) }); }
  for (const m of grew.values()) if (m.value > 0) {
    const k = `${m.appId}\n${m.store}`, d = by.get(k) ?? { appId: m.appId, store: m.store, value: 0, first: m.day, last: m.day };
    by.set(k, { ...d, value: d.value + m.value, first: m.day < d.first ? m.day : d.first, last: m.day > d.last ? m.day : d.last });
  }
  // Several changes of one review: what it was at the last look counts.
  const changed = new Map<string, Since['changed'][number]>();
  for (const c of mine(b.changes, (x) => x.at).sort((x, y) => x.at.localeCompare(y.at))) { const review = b.reviews.find((r) => r.store === c.store && r.productId === c.productId && r.id === c.id), k = `${c.store}\n${c.id}`; if (review && !changed.has(k)) changed.set(k, { appId: c.appId, review, was: c }); }
  return {
    from, downloads: [...by.values()].filter((d) => d.value > 0), states: mine(b.steps, (x) => x.at).filter((s) => TOLD.has(s.state)).sort((x, y) => y.at.localeCompare(x.at)),
    reviews: mine(b.reviews, (x) => x.seenAt).filter((r) => !changed.has(`${r.store}\n${r.id}`)).sort((x, y) => y.at.localeCompare(x.at)), changed: [...changed.values()],
    moments: moments(b).filter((m) => (appId === null || m.appId === appId) && m.at !== null && m.at > from),
  };
}
