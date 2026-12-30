// Small things worth a smile: the first download from a country, the hundredth download, the best week. Pure. Every
// number is per store, because the stores do not count the same way. "First" is only said when the whole life of the app is
// here, or when it was not there in the days before.
import { shift, type Board } from './views.ts';

export type Moment = { store: string; productId: string; appId: number; day: string; /** When it reached this computer. */ at: string | null }
  & ({ kind: 'first' } | { kind: 'place'; country: string } | { kind: 'total'; count: number } | { kind: 'week'; count: number } | { kind: 'day'; count: number } | { kind: 'review'; country: string; id: string });

/** 10, 25, 50, 100, 250, 500, 1000, ... */
export const steps = (until: number): number[] => { const out: number[] = []; for (let p = 10; p <= until; p *= 10) out.push(...[p, p * 2.5, p * 5].filter((x) => x <= until)); return out; };
const monday = (day: string): string => shift(day, -((new Date(day).getUTCDay() + 6) % 7));

/** Did this app start while Appano was already counting? Then nothing older is missing. */
export function complete(b: Board, p: Board['products'][number]): boolean {
  if (!p.asked) return false;
  const made = b.releases.filter((r) => r.store === p.store && r.productId === p.id && r.createdAt).map((r) => r.createdAt!.slice(0, 10)).sort()[0], start = b.history.days.filter((d) => d.store === p.store && d.productId === p.id).map((d) => d.day).sort()[0];
  return made ? made >= p.asked : !!start && start > p.asked;
}

export function moments(b: Board): Moment[] {
  const out: Moment[] = [];
  for (const p of b.products) {
    const days = b.history.days.filter((d) => d.store === p.store && d.productId === p.id).sort((x, y) => x.day.localeCompare(y.day)), own = { store: p.store, productId: p.id, appId: p.appId };
    if (days.length) {
      const all = complete(b, p), opened = days.find((d) => d.value > 0), start = days[0].day, at = new Map(days.map((d) => [d.day, d.seenAt]));
      if (all && opened) out.push({ ...own, kind: 'first', day: opened.day, at: opened.seenAt });
      // When older days are missing, the first two weeks only show where people come from anyway.
      for (const x of b.history.places) if (x.store === p.store && x.productId === p.id && (all || x.day >= shift(start, 14))) out.push({ ...own, kind: 'place', country: x.country, day: x.day, at: at.get(x.day) ?? null });
      let total = 0, best = 0; const weeks = new Map<string, { sum: number; days: number; last: string }>();
      for (const d of days) {
        for (const s of steps(total + d.value)) if (s > total) out.push({ ...own, kind: 'total', count: s, day: d.day, at: d.seenAt });
        total += d.value;
        if (d.value > best) { if (best > 0 && d.value >= 5 && d.day >= shift(start, 14)) out.push({ ...own, kind: 'day', count: d.value, day: d.day, at: d.seenAt }); best = d.value; }
        const k = monday(d.day), w = weeks.get(k) ?? { sum: 0, days: 0, last: d.day }; weeks.set(k, { sum: w.sum + d.value, days: w.days + 1, last: d.day });
      }
      let top = 0, whole = 0;
      for (const [k, w] of [...weeks].sort()) { if (w.days < 7) continue; if (w.sum > top) { if (whole >= 3 && w.sum >= 5) out.push({ ...own, kind: 'week', count: w.sum, day: k, at: at.get(w.last) ?? null }); top = w.sum; } whole++; }
    }
    const seen = new Set<string>();
    for (const r of b.reviews.filter((x) => x.store === p.store && x.productId === p.id && x.place).sort((x, y) => x.at.localeCompare(y.at))) { if (seen.size && !seen.has(r.place!)) out.push({ ...own, kind: 'review', country: r.place!, id: r.id, day: r.at.slice(0, 10), at: r.seenAt ?? null }); seen.add(r.place!); }
  }
  // Of the records only the newest one is still true.
  const last = new Map(out.filter((m) => m.kind === 'day' || m.kind === 'week').map((m) => [`${m.store}\n${m.productId}\n${m.kind}`, m]));
  return out.filter((m) => (m.kind !== 'day' && m.kind !== 'week') || last.get(`${m.store}\n${m.productId}\n${m.kind}`) === m).sort((x, y) => y.day.localeCompare(x.day) || size(y) - size(x));
}
/** On the same day the bigger one is on top, and the very first one comes last. */
const size = (m: Moment): number => (m.kind === 'first' ? -1 : 'count' in m ? m.count : 0);
export const momentKey = (m: Moment): string => [m.store, m.productId, m.kind, 'country' in m ? m.country : 'count' in m ? m.count : '', m.day].join('\n');
