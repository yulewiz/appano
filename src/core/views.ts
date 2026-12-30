// What each page shows, worked out from the raw rows. Pure functions: no database, no window, no clock of their own.
import type { AppRow, ChangeRow, ProductRow, ReleaseRow, StepRow, SyncRow } from './db.ts';
import type { Metric, ReleaseState, Review, Trouble } from './types.ts';

export interface Board { now: string; apps: AppRow[]; sources: { id: number; connector: string; trouble?: Trouble }[]; products: (ProductRow & { icon?: string })[]; releases: ReleaseRow[]; steps: StepRow[]; reviews: (Review & { seenAt?: string | null })[]; changes: ChangeRow[]; metrics: (Metric & { seenAt?: string | null })[]; syncs: SyncRow[];
  /** By how much each day grew since the last visit. */
  arrivals: { store: string; productId: string; day: string; name: string; at: string; value: number }[];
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

/** What one store has told, app by app. An app that came later had no downloads before, but its average counts from its own first
 * day. It is known from the first day of its store until its own newest day: it does not
 * wait for the others. */
interface Told { store: string; first: string; apps: { id: string; first: string; last: string; by: Map<string, number> }[] }
function told(b: Board, appId: number | null, country = ''): Told[] {
  const out: Told[] = [];
  for (const p of b.products) {
    if (appId !== null && p.appId !== appId) continue;
    const mine = (x: { store: string; productId: string }) => x.store === p.store && x.productId === p.id, all = b.history.days.filter(mine), by = new Map<string, number>(); if (!all.length) continue;
    if (country) { for (const m of b.metrics) if (mine(m) && DOWNLOAD.has(m.name) && m.dims?.country === country) by.set(m.day, (by.get(m.day) ?? 0) + m.value); } else for (const d of all) by.set(d.day, d.value);
    const line = all.map((d) => d.day).sort(), s = out.find((x) => x.store === p.store) ?? out[out.push({ store: p.store, first: line[0], apps: [] }) - 1];
    // Asked for older days, the store had none: there were no downloads yet.
    for (const d of [line[0], p.asked ?? line[0]]) if (d < s.first) s.first = d;
    s.apps.push({ id: p.id, first: line[0], last: line.at(-1)!, by });
  }
  return out.sort((x, y) => x.store.localeCompare(y.store));
}
const on = (s: Told, a: Told['apps'][number], day: string): number | null => (day < s.first || day > a.last ? null : a.by.get(day) ?? 0);
/** The sum of what is known. Nothing known is not zero. */
const add = (x: (number | null)[]): number | null => (x.some((v) => v !== null) ? sum(x) : null);

const SILENT = 10;
/** One value per day and store. `null` = the store has not given that day yet, which is not the same as zero. `last`: the newest
 * day it has given. `whole`: until here all its apps are in, later days may still grow. An app that has been silent for much
 * longer than the others (its key broke, it left the store) does not count there. */
export interface Series { store: string; days: string[]; values: (number | null)[]; last: string; whole: string }
const series = (s: Told, span: string[]): Series => {
  const ends = s.apps.map((a) => a.last).sort(), last = ends.at(-1)!;
  return { store: s.store, days: span, values: span.map((d) => add(s.apps.map((a) => on(s, a, d)))), last, whole: ends.find((x) => x >= shift(last, -SILENT))! };
};
export const downloads = (b: Board, appId: number | null, span: string[], country = ''): Series[] => told(b, appId, country).map((s) => series(s, span));

export interface Period {
  /** The days counted, and what each chosen store gave on them. `null`: no day of them has been given. */
  days: string[]; now: Series[]; total: number | null;
  /** Per day the store has told about: a day that is still missing is not a day without downloads. */
  average: number | null;
  /** The same days one period before. `null` when they are not all known. `same`: every day of the period is in, so it is all of the period before too. */
  earlier: number | null; same: boolean;
  /** The same comparison day by day, for the line in the chart. */
  before: (number | null)[];
  /** Newest day of the chosen stores, and the stores that are not that far yet. */
  last: string; late: { store: string; last: string }[];
}
/** The newest n days, the same ones whichever store is chosen: that way the stores add up. They end where the fastest store
 * ends. An app that is slower counts with the days it has given, and is compared with exactly as many days before. */
export function period(b: Board, appId: number | null, n: number, store = '', country = ''): Period | null {
  const all = told(b, appId, country); if (!all.length) return null;
  const end = all.flatMap((s) => s.apps.map((a) => a.last)).sort().at(-1)!, span = days(end, n), mine = all.filter((s) => !store || s.store === store), now = mine.map((s) => series(s, span)), last = now.map((s) => s.last).sort().at(-1) ?? end;
  const apps = mine.flatMap((s) => s.apps.map((a) => ({ on: (d: string) => on(s, a, d), first: a.first }))), there = span.map((d) => apps.filter((a) => a.on(d) !== null)), known = there.some((x) => x.length > 0);
  const before = span.map((d, i) => { const x = there[i].map((a) => a.on(shift(d, -n))); return x.length && x.every((v) => v !== null) ? sum(x) : null; });
  const average = add(apps.map((a) => { const x = span.filter((d) => d >= a.first).map(a.on).filter((v) => v !== null); return x.length ? sum(x) / x.length : null; }));
  return { days: span, now, total: add(now.flatMap((s) => s.values)), average, earlier: known && span.every((_, i) => !there[i].length || before[i] !== null) ? sum(before) : null, same: there.every((x) => x.length === apps.length), before, last, late: now.filter((s) => s.whole < last).map((s) => ({ store: s.store, last: s.whole })) };
}

/** Every day that is in, so that the countries add up to the total. */
export function countries(b: Board, appId: number | null, span: string[], store = ''): { country: string; value: number }[] {
  const own = new Set(b.products.filter((p) => (appId === null || p.appId === appId) && (!store || p.store === store)).map((p) => `${p.store}|${p.id}`)), by = new Map<string, number>();
  for (const m of b.metrics) if (DOWNLOAD.has(m.name) && m.dims?.country && own.has(`${m.store}|${m.productId}`) && m.day >= span[0] && m.day <= span.at(-1)!) by.set(m.dims.country, (by.get(m.dims.country) ?? 0) + m.value);
  return [...by].map(([country, value]) => ({ country, value })).filter((x) => x.value > 0).sort((x, y) => y.value - x.value);
}

/** When was this page's data last really read. The oldest success counts. `broken`: how many connections need a look. */
export function freshness(b: Board, appId: number | null): { oldest: string | null; broken: number } {
  const own = b.syncs.filter((s) => b.products.some((p) => p.store === s.store && p.id === s.productId && (appId === null || p.appId === appId)));
  const ok = own.map((s) => s.okAt).filter((x): x is string => !!x).sort();
  const bad = own.filter((s) => s.trouble && s.trouble !== 'missing').map((s) => b.products.find((p) => p.store === s.store && p.id === s.productId)!.sourceId);
  // A connection may be in trouble without an app of its own.
  return { oldest: ok[0] ?? null, broken: new Set([...bad, ...(appId === null ? b.sources.filter((s) => s.trouble).map((s) => s.id) : [])]).size };
}
