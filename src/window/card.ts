// The release card: a yellow sign with the version on it, made to be shown to others, and below it the plain comparison.
// The same card is drawn once as a page and once as a picture.
import type { Card } from '../core/card.ts';
import type { speaker } from './text.ts';

export interface CardLook { app: string; store: string; icon?: string; hide: boolean; say: ReturnType<typeof speaker> }
const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const stars = (c: Card) => c.reviews.reduce((a, r) => a + r.rating, 0) / c.reviews.length;

/** The day in words. A full time is shown on the user's own clock. */
export const when = (c: Card, say: CardLook['say']): string => (!c.released ? '' : c.released.at ? `${say.date(c.released.at)} ${say.time(c.released.at)}` : say.date(c.released.day));

/** At most three facts: what is not known is left out, never shown as zero. */
export function facts(c: Card, o: CardLook): { name: string; big: string; small: string }[] {
  const { t, num, span } = o.say, out: { name: string; big: string; small: string }[] = [];
  if (c.n && !o.hide) out.push({ name: t('cardFirst', { n: c.n }), big: num(c.after), small: c.before === null ? t('cardDownloads') : t('cardBefore', { n: c.n, m: num(c.before) }) });
  else if (c.n && c.before && !c.few) out.push({ name: t('cardFirst', { n: c.n }), big: `${c.after >= c.before ? '+' : '−'}${t('percent', { n: Math.abs(Math.round((c.after / c.before - 1) * 100)) })}`, small: t('cardThan', { n: c.n }) });
  if (c.updates && !o.hide) out.push({ name: t('cardUpdates'), big: num(c.updates), small: t('cardPhones', { n: c.updates }) });
  if (c.review !== null) { const [big, ...rest] = span(c.review).split(' '); out.push({ name: t('in_review'), big, small: rest.join(' ') }); }
  if (c.reviews.length) out.push({ name: t('cardReviews'), big: num(c.reviews.length), small: t('cardStars', { n: num(stars(c), 1) }) });
  else if (out.length < 3 && c.released) out.push({ name: t('cardReviews'), big: '0', small: t('cardNoReview') });
  return out.slice(0, 3);
}

/** Bars of 15 days on a 0..1 scale. `null`: the store has not given that day. */
const bars = (c: Card): (number | null)[] => { const m = Math.max(1, ...c.daily.map((d) => d.value ?? 0)); return c.daily.map((d) => (d.value === null ? null : d.value / m)); };

export function page(c: Card, o: CardLook): string {
  const { t } = o.say, b = bars(c), known = b.some((v) => v !== null);
  return `<div class="sheet"><div class="top">${o.icon ? `<img src="${esc(o.icon)}" alt="">` : ''}<div><b>${esc(o.app)}</b><span>${esc([o.store, when(c, o.say)].filter(Boolean).join(', '))}</span></div></div><div class="big" id="dialog-title">${esc(c.line.release.version)}</div>
${known ? `<svg viewBox="0 0 450 104" role="img" aria-label="${t('total')}">${b.map((v, i) => (v === null ? `<circle cx="${i * 30 + 15}" cy="82" r="2.5" fill="#141413" opacity=".35"/>` : `<rect x="${i * 30 + 3}" y="${84 - Math.max(2, v * 78)}" width="24" height="${Math.max(2, v * 78)}" rx="3" fill="#141413" opacity="${i < 7 ? 0.32 : 1}"/>`)).join('')}<path d="M217 102h16l-8-11z" fill="#141413"/></svg>` : ''}
<dl>${facts(c, o).map((f) => `<div><dt>${esc(f.name)}</dt><dd>${esc(f.big)}<small>${esc(f.small)}</small></dd></div>`).join('')}</dl><footer><span>${t('card')}</span><span>Appano</span></footer></div>`;
}

/** The comparison in a table and what can not be read out of it. A difference is taken from the numbers as they are written: 51.9 and 96.4 are 44.5 apart. */
export function notes(c: Card, o: CardLook, storeName: (s: string) => string): string {
  const { t, num, date } = o.say, r = c.released, diff = (x: number, y: number, d = 0) => { const [a, b] = [x, y].map((v) => Math.round(v * 10 ** d)); return `${a > b ? '+' : a < b ? '−' : ''}${num(Math.abs(a - b) / 10 ** d, d)}`; }, out: string[] = [];
  if (!r) return `<p class="note">${t('cardNone')}</p>`;
  const table = c.n && c.before !== null ? `<table><thead><tr><th></th><th class="n">${t('cardPrev', { n: c.n })}</th><th class="n">${t('cardNext', { n: c.n })}</th><th class="n">${t('diff')}</th></tr></thead><tbody><tr><td>${t('total')}</td><td class="n">${num(c.before)}</td><td class="n"><b>${num(c.after)}</b></td><td class="n">${diff(c.after, c.before)}</td></tr><tr><td>${t('average')}</td><td class="n">${num(c.before / c.n, 1)}</td><td class="n"><b>${num(c.after / c.n, 1)}</b></td><td class="n">${diff(c.after / c.n, c.before / c.n, 1)}</td></tr></tbody></table>` : '';
  if (!c.n) out.push(t(c.daily.some((d) => d.value !== null) ? 'cardWait' : 'cardNoNumbers'));
  else {
    if (c.n < 7) out.push(t('cardSoFar', { n: c.n }));
    if (c.few) out.push(t('cardFew'));
    out.push(c.near.length ? t('cardNear', { l: c.near.map((x) => `${x.version} (${storeName(x.store)}, ${date(x.day)})`).join(', ') }) : t('cardAlone'));
  }
  return `${table}<p class="note">${out.map(esc).join(' ')}</p><p class="note">${t(({ user: 'dayUser', store: 'dayStore', seen: 'daySeen', report: 'dayReport' } as const)[r.by])}</p>`;
}

/** The picture people share: 1080 x 1350, the sign without the table. */
export async function picture(c: Card, o: CardLook): Promise<Blob> {
  const W = 1080, H = 1350, P = 84, cv = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = cv.getContext('2d')!, INK = '#141413', { t } = o.say;
  const font = (w: number, s: number) => { g.font = `${w} ${s}px Overpass, "Helvetica Neue", Arial, sans-serif`; }, write = (s: string, x: number, y: number, max = W - 2 * P) => { let k = s; if (g.measureText(k).width > max) { while (k.length > 1 && g.measureText(`${k}…`).width > max) k = k.slice(0, -1); k += '…'; } g.fillText(k, x, y); };
  await Promise.all([400, 600, 700, 800, 900].map((w) => document.fonts.load(`${w} 40px Overpass`, 'Ağ1')));
  g.fillStyle = '#ffc917'; g.fillRect(0, 0, W, H); g.fillStyle = INK; g.textBaseline = 'alphabetic';
  let x = P;
  if (o.icon) { const i = new Image(); i.src = o.icon; await i.decode(); g.save(); g.beginPath(); g.roundRect(P, P, 132, 132, 30); g.clip(); g.drawImage(i, P, P, 132, 132); g.restore(); x += 132 + 32; }
  font(800, 50); write(o.app, x, P + 62, W - P - x); font(600, 34); write([o.store, when(c, o.say)].filter(Boolean).join(', '), x, P + 112, W - P - x);
  let size = 380; do { size -= 6; font(900, size); } while (g.measureText(c.line.release.version).width > W - 2 * P && size > 90);
  const base = 330 + size * 0.71; g.fillText(c.line.release.version, P - size * 0.03, base);
  const b = bars(c), top = 700, foot = 920, w = (W - 2 * P) / 15;
  if (b.some((v) => v !== null)) {
    b.forEach((v, i) => { const X = P + i * w; g.globalAlpha = v === null ? 0.35 : i < 7 ? 0.32 : 1; g.beginPath(); if (v === null) g.arc(X + w / 2, foot - 6, 5, 0, 7); else { const h = Math.max(5, v * (foot - top)); g.roundRect(X + 5, foot - h, w - 10, h, Math.min(8, h / 2)); } g.fill(); }); g.globalAlpha = 1;
    const m = P + 7.5 * w; g.beginPath(); g.moveTo(m - 18, foot + 40); g.lineTo(m + 18, foot + 40); g.lineTo(m, foot + 14); g.fill();
  }
  g.fillRect(P, 1000, W - 2 * P, 7);
  facts(c, o).forEach((f, i) => { const X = P + (i * (W - 2 * P)) / 3, max = (W - 2 * P) / 3 - 24; font(600, 32); write(f.name, X, 1062, max); font(800, 82); write(f.big, X, 1148, max); font(600, 29); f.small.split(' ').reduce<string[]>((l, x) => { const last = l.at(-1)!; if (g.measureText(`${last} ${x}`).width > max && last) l.push(x); else l[l.length - 1] = last ? `${last} ${x}` : x; return l; }, ['']).slice(0, 2).forEach((l, k) => write(l, X, 1192 + k * 36, max)); });
  font(700, 32); g.fillText(t('card'), P, H - P + 10); g.textAlign = 'right'; g.fillText('Appano', W - P, H - P + 10);
  return new Promise((ok, no) => cv.toBlob((x) => (x ? ok(x) : no(new Error('no picture'))), 'image/png'));
}
