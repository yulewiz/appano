import type { Series } from '../core/views.ts';
import type { speaker } from './text.ts';

export interface ChartInput { series: Series[]; names: string[]; before?: (number | null)[]; marks: { day: string; label: string; key: string }[]; say: ReturnType<typeof speaker> }

/** Stacked bars per day. A day a store has not given yet stays empty and the tip says so: it is never drawn as zero. */
/** A store keeps its colour, whatever else is on the chart. */
export const inkOf = (store: string): string => ({ 'app-store': 'a', 'google-play': 'b' })[store] ?? 'grey';

export function draw(box: HTMLElement, o: ChartInput): void {
  const { say: { t, num, date } } = o, svg = box.querySelector('svg')!, tip = box.querySelector<HTMLElement>('.tip')!, span = o.series[0].days, n = span.length;
  const W = svg.clientWidth, H = svg.clientHeight, L = 48, B = 48, T = 12, esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const tot = span.map((_, i) => o.series.reduce((a, s) => a + (s.values[i] ?? 0), 0)), top = Math.max(4, ...tot, ...(o.before ?? []).map((x) => x ?? 0));
  const p = 10 ** Math.floor(Math.log10(top / 3)), step = Math.max(1, [1, 2, 2.5, 5, 10].map((x) => x * p).find((x) => top / x <= 4)!), max = Math.ceil(top / step) * step;
  const X = (i: number) => L + ((W - L) * (i + 0.5)) / n, Y = (v: number) => T + (H - B - T) * (1 - v / max), bw = Math.min(24, (W - L) / n - (n > 60 ? 1 : 2));
  let h = '';
  for (let v = 0; v <= max + 0.001; v += step) h += `<line x1="${L}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 9}" y="${Y(v) + 5}" text-anchor="end">${num(v, 1)}</text>`;
  for (let i = 0; i < n; i++) {
    let a = 0;
    // A store is still missing: the bar is pale, because the day will grow. Before its first day there was nothing to come.
    const part = o.series.some((x) => span[i] > x.whole);
    o.series.forEach((s, k) => {
      const v = s.values[i]; if (!v) return;
      const y0 = Y(a) - (k && Y(a) - Y(a + v) > 3 ? 1.5 : 0), y1 = Y(a + v), last = o.series.slice(k + 1).every((z) => !z.values[i]), r = last ? Math.min(3, bw / 2, y0 - y1) : 0; a += v;
      h += `<path d="M${X(i) - bw / 2} ${y0}V${y1 + r}q0-${r} ${r}-${r}h${Math.max(0, bw - 2 * r)}q${r} 0 ${r} ${r}V${y0}z" fill="var(--${inkOf(s.store)})"${part ? ' opacity=".4"' : ''}/>`;
    });
  }
  if (o.before) { let pen = 'M'; h += `<path d="${o.before.map((v, i) => { if (v === null) { pen = 'M'; return ''; } const c = `${pen}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`; pen = 'L'; return c; }).join('')}" fill="none" stroke="var(--grey)" stroke-width="2" stroke-linejoin="round"/>`;
    // A day between two unknown ones has no line, so it gets a dot.
    o.before.forEach((v, i) => { if (v !== null && (o.before![i - 1] ?? null) === null && (o.before![i + 1] ?? null) === null) h += `<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="3" fill="var(--grey)"/>`; }); }
  const every = Math.max(1, Math.round(n / (W > 620 ? 6 : 3)));
  for (let i = n - 1; i >= 0; i -= every) if (X(i) > L + 20) h += `<text x="${Math.min(X(i), W - 20)}" y="${H - B + 20}" text-anchor="middle">${date(span[i])}</text>`;
  for (const m of o.marks) { const i = span.indexOf(m.day); if (i < 0) continue; const x = X(i), y = H - 12; h += `<line x1="${x}" x2="${x}" y1="${T}" y2="${y - 8}" stroke="var(--ink)" stroke-dasharray="2 4" opacity=".4"/><g data-card="${esc(m.key)}"><rect x="${x - 13}" y="${y - 14}" width="26" height="26" fill="transparent"/><path d="M${x - 7} ${y + 5}h14l-7-12z" fill="var(--ink)"/></g>`; }
  svg.innerHTML = `${h}<line class="at" y1="${T}" y2="${H - B}" stroke="var(--ink)" visibility="hidden"/>`;
  const at = svg.querySelector('.at')!;
  svg.onpointermove = (e) => {
    const r = svg.getBoundingClientRect(), i = Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left - L) / (W - L)) * n))), x = X(i), here = o.marks.filter((m) => m.day === span[i]);
    at.setAttribute('x1', `${x}`); at.setAttribute('x2', `${x}`); at.setAttribute('visibility', 'visible');
    tip.innerHTML = `<b>${date(span[i], true)}</b>${o.series.flatMap((s, k) => (s.values[i] !== null ? [`${esc(o.names[k])}: ${num(s.values[i]!)}`] : span[i] > s.last ? [`${esc(o.names[k])}: ${t('notYet')}`] : [])).join('<br>')}${o.series.length > 1 && o.series.every((s) => s.values[i] !== null) ? `<br>${t('totalOf')}: ${num(tot[i])}` : ''}${o.before && o.before[i] !== null ? `<br>${t('previous')}: ${num(o.before[i]!)}` : ''}${here.map((m) => `<br>${esc(m.label)}`).join('')}`;
    tip.style.visibility = 'visible'; tip.style.left = `${Math.min(Math.max(0, x + (x > W / 2 ? -tip.offsetWidth - 14 : 14)), W - tip.offsetWidth)}px`;
  };
  svg.onpointerleave = () => { tip.style.visibility = 'hidden'; at.setAttribute('visibility', 'hidden'); };
}
