// What each page shows, worked out from the raw rows. Pure functions: no database, no window, no clock of their own.
import type { AppRow, ChangeRow, ProductRow, ReleaseRow, StepRow, SyncRow } from './db.ts';
import type { Metric, ReleaseState, Review } from './types.ts';

export interface Board { now: string; apps: AppRow[]; sources: { id: number; connector: string }[]; products: (ProductRow & { icon?: string })[]; releases: ReleaseRow[]; steps: StepRow[]; reviews: (Review & { seenAt?: string | null })[]; changes: ChangeRow[]; metrics: (Metric & { seenAt?: string | null })[]; syncs: SyncRow[];
  /** Everything there is, short: downloads per day, and the first day of each country. */
  history: { days: { store: string; productId: string; day: string; value: number; seenAt: string | null }[]; places: { store: string; productId: string; country: string; day: string }[] };
  /** The end of the visit before this one. `null` on the very first visit. */
  from: string | null }

const DAY = 864e5;
/** The picture of an app: the App Store's one if there are two. */
export const iconOf = (b: Pick<Board, 'products'>, appId: number): string | undefined => b.products.filter((p) => p.appId === appId && p.icon).sort((x, y) => x.store.localeCompare(y.store))[0]?.icon;
export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);
export const shift = (day: string, n: number): string => dayOf(new Date(Date.parse(day) + n * DAY));
export const days = (last: string, n: number): string[] => Array.from({ length: n }, (_, i) => shift(last, i - n + 1));
export const sum = (a: (number | null)[]): number => a.reduce<number>((x, y) => x + (y ?? 0), 0);

export const ON_THE_WAY: ReleaseState[] = ['preparing', 'submitted', 'in_review', 'rejected', 'approved'];
export const IN_STORE: ReleaseState[] = ['live', 'rolling_out', 'halted'];

/** "2.10.0" is newer than "2.9.1". */
export const byVersion = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true });

export interface VersionLine { release: ReleaseRow; product: ProductRow; app: AppRow; since: string | null }

export function lines(b: Board, appId: number | null): VersionLine[] {
  const out: VersionLine[] = [];
  for (const release of b.releases) {
    const product = b.products.find((p) => p.store === release.store && p.id === release.productId), app = b.apps.find((a) => a.id === product?.appId);
    if (!product || !app || (appId !== null && app.id !== appId)) continue;
    const same = b.steps.filter((s) => s.store === release.store && s.productId === release.productId && s.platform === release.platform && s.version === release.version && s.state === release.state);
    out.push({ release, product, app, since: same.map((s) => s.at).sort().at(-1) ?? null });
  }
  return out.sort((x, y) => x.app.id - y.app.id || byVersion(y.release.version, x.release.version));
}

/** A version on its way is only interesting if it is newer than what is in that store. */
export const onTheWay = (all: VersionLine[]): VersionLine[] => all.filter((l) => ON_THE_WAY.includes(l.release.state)
  && !all.some((o) => o.product === l.product && o.release.platform === l.release.platform && IN_STORE.includes(o.release.state) && byVersion(o.release.version, l.release.version) >= 0));
export const inStore = (all: VersionLine[]): VersionLine[] => all.filter((l) => IN_STORE.includes(l.release.state));

export type Task = { kind: 'rejected' | 'approved' | 'halted'; line: VersionLine } | { kind: 'reviews'; app: AppRow; count: number; worst: number } | { kind: 'connection'; product: ProductRow; sync: SyncRow; whole: boolean };

/** Things that wait for the user, most urgent first. A missing optional field is not a task, the page itself says so. */
export function tasks(b: Board, appId: number | null): Task[] {
  const all = lines(b, appId), out: Task[] = [];
  for (const state of ['rejected', 'halted', 'approved'] as const) for (const line of state === 'halted' ? inStore(all) : onTheWay(all)) if (line.release.state === state) out.push({ kind: state, line });
  for (const app of b.apps) {
    const open = reviews(b, app.id).filter((r) => !r.reply);
    if ((appId === null || app.id === appId) && open.length) out.push({ kind: 'reviews', app, count: open.length, worst: Math.min(...open.map((r) => r.rating)) });
  }
  const told = new Set<string>();
  for (const s of b.syncs) {
    const product = b.products.find((p) => p.store === s.store && p.id === s.productId);
    if (product && (appId === null || product.appId === appId) && s.trouble && s.trouble !== 'missing' && s.trouble !== 'network' && s.trouble !== 'quota') {
      // A refused key stops everything it opens: that is one thing to do, not one for each app and each kind of number.
      const whole = s.trouble === 'auth', id = `${product.sourceId}|${whole ? '' : s.capability}|${s.trouble}`;
      if (!told.has(id)) out.push({ kind: 'connection', product, sync: s, whole });
      told.add(id);
    }
  }
  return out;
}

export const reviews = (b: Board, appId: number | null): Review[] => {
  const own = new Set(b.products.filter((p) => appId === null || p.appId === appId).map((p) => `${p.store}|${p.id}`));
  return b.reviews.filter((r) => own.has(`${r.store}|${r.productId}`)).sort((x, y) => y.at.localeCompare(x.at));
};

/** Names that count as a download. Repeat downloads are kept apart. */
export const DOWNLOAD = new Set(['installs.first', 'installs.users']);

/** One value per day and store. `null` = the store has not given that day yet, which is not the same as zero. */
export interface Series { store: string; days: string[]; values: (number | null)[]; last: string | null }

export function downloads(b: Board, appId: number | null, span: string[], country = ''): Series[] {
  const own = b.products.filter((p) => appId === null || p.appId === appId), out: Series[] = [];
  for (const store of [...new Set(own.map((p) => p.store))].sort()) {
    const ids = own.filter((p) => p.store === store).map((p) => p.id), rows = b.metrics.filter((m) => m.store === store && ids.includes(m.productId) && DOWNLOAD.has(m.name));
    if (!rows.length) continue;
    // With several apps the store is "in" for a day only when every app is in: otherwise the total would dip.
    const first = rows.map((m) => m.day).sort()[0], last = ids.map((id) => rows.filter((m) => m.productId === id).map((m) => m.day).sort().at(-1)).filter((x): x is string => !!x).sort()[0];
    const by = new Map<string, number>();
    for (const m of rows) if (!country || m.dims?.country === country) by.set(m.day, (by.get(m.day) ?? 0) + m.value);
    out.push({ store, days: span, values: span.map((d) => (d < first || d > last ? null : by.get(d) ?? 0)), last });
  }
  return out;
}

export interface Period {
  /** The days counted, and what each chosen store gave on them. */
  days: string[]; now: Series[]; total: number;
  /** The same number of days before. `null` when they are not all known. */
  earlier: number | null;
  /** Newest day of the chosen stores, and the stores that are not that far yet. */
  last: string; late: { store: string; last: string }[];
}
/** The newest n days, the same ones whichever store is chosen: that way the stores add up. They end where the fastest store
 * ends. A slower store counts with the days it has given, and is compared with exactly as many days before. */
export function period(b: Board, appId: number | null, n: number, store = '', country = ''): Period | null {
  const ends = downloads(b, appId, []).filter((s): s is Series & { last: string } => !!s.last); if (!ends.length) return null;
  const end = ends.map((s) => s.last).sort().at(-1)!, pick = (to: string) => downloads(b, appId, days(to, n), country).filter((s) => !store || s.store === store);
  const now = pick(end), old = pick(shift(end, -n)), mine = ends.filter((s) => !store || s.store === store), last = mine.map((s) => s.last).sort().at(-1) ?? end;
  const pairs = now.flatMap((s) => s.values.flatMap((v, i) => (v === null ? [] : [old.find((o) => o.store === s.store)?.values[i] ?? null])));
  return { days: days(end, n), now, total: sum(now.flatMap((s) => s.values)), earlier: pairs.length && pairs.every((v) => v !== null) ? sum(pairs) : null, last, late: mine.filter((s) => s.last < last).map(({ store, last }) => ({ store, last })) };
}

export function countries(b: Board, appId: number | null, span: string[]): { country: string; value: number }[] {
  const own = new Set(b.products.filter((p) => appId === null || p.appId === appId).map((p) => `${p.store}|${p.id}`)), by = new Map<string, number>();
  for (const m of b.metrics) if (DOWNLOAD.has(m.name) && m.dims?.country && own.has(`${m.store}|${m.productId}`) && m.day >= span[0] && m.day <= span.at(-1)!) by.set(m.dims.country, (by.get(m.dims.country) ?? 0) + m.value);
  return [...by].map(([country, value]) => ({ country, value })).filter((x) => x.value > 0).sort((x, y) => y.value - x.value);
}

/** When was this page's data last really read. The oldest success counts. `broken`: how many connections need a look. */
export function freshness(b: Board, appId: number | null): { oldest: string | null; broken: number } {
  const own = b.syncs.filter((s) => b.products.some((p) => p.store === s.store && p.id === s.productId && (appId === null || p.appId === appId)));
  const ok = own.map((s) => s.okAt).filter((x): x is string => !!x).sort();
  return { oldest: ok[0] ?? null, broken: new Set(own.filter((s) => s.trouble && s.trouble !== 'missing').map((s) => b.products.find((p) => p.store === s.store && p.id === s.productId)!.sourceId)).size };
}
