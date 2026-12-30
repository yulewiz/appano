// The window. It holds no secret and no rule: it asks the desk for the board, works out the pages with src/core/views and
// draws them. Text from the stores is always escaped.
import { complete, moments, type Moment } from '../core/firsts.ts';
import { news } from '../core/news.ts';
import { since } from '../core/since.ts';
import type { Report } from '../core/sync.ts';
import { ConnectorError, type Field } from '../core/types.ts';
import type { Ask } from '../desk/api.ts';
import type { Bell } from '../desk/shell.ts';
import { byVersion, period, countries, iconOf, dayOf, days, downloads, freshness, IN_STORE, inStore, lines, onTheWay, reviews, shift, sum, tasks, type Board, type Series, type VersionLine } from '../core/views.ts';
import { card, outNow, released, releaseDays, usualReview } from '../core/card.ts';
import { notes, page as cardPage, picture, type CardLook } from './card.ts';
import { draw, inkOf, type ChartInput } from './chart.ts';
import { codeTyped } from './code.ts';
import { deskName, STATE_SAID, storeName, teller } from './said.ts';
import { LANGS, MENU, speaker, type Key, type Lang } from './text.ts';

interface Kind { id: string; name: string; fields: Field[]; steps: string[]; capabilities: string[] }
type Data = Omit<Board, 'sources'> & { sources: (Board['sources'][number] & { fields: Record<string, string> })[]; kinds: Kind[]; demo: boolean };
type Page = 'today' | 'versions' | 'downloads' | 'reviews' | 'connections';

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T, token = document.querySelector<HTMLMetaElement>('meta[name=appano]')!.content;
const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const lang: Lang = ((navigator.languages ?? [navigator.language]).map((l) => l.slice(0, 2)).find((l) => l in LANGS) ?? 'en') as Lang;
const say = speaker(lang), { t, num, date, place, conn } = say, { said, told } = teller(say);
document.documentElement.lang = lang;


const HOME: Record<string, string> = { 'app-store': 'https://appstoreconnect.apple.com/apps', 'google-play': 'https://play.google.com/console' };
const see = { app: null as number | null, page: 'today' as Page, span: 30, store: '', country: '', previous: false, firsts: false, stars: '' as '' | 'open' | 'all' | 'low' | 'changed', review: '' };
let data: Data, busy = false, charts: { id: string; input: ChartInput }[] = [];

const icon = (d: string, size = 26) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON: Record<Page | 'all', string> = {
  all: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>', today: '<path d="M3 4h18v9H3zM12 13v8M8 21h8M7 8.5h6"/>', versions: '<path d="M3 13l18-9-6 17-4-7zM11 14l10-10"/>',
  downloads: '<path d="M12 3v12M7 11l5 5 5-5M4 20h16"/>', reviews: '<path d="M4 4h16v12h-9l-5 4v-4H4z"/><path d="M8 8.5h8M8 12h5"/>', connections: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 01-12 0zM12 17v4"/>',
};
const PAGES: Page[] = ['today', 'versions', 'downloads', 'reviews'];

/** Over the local server. In the desktop app `start` puts the native desk in its place. */
let ask: Ask = async (path, body) => {
  const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'x-appano': token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }), j = await r.json();
  if (!r.ok) throw j.trouble ? new ConnectorError(j.trouble, j.error) : new Error(t('error'));
  return j;
};
/** What went wrong, in the user's language. */
const why = (e: unknown): string => { if (!(e instanceof ConnectorError)) return t('error'); const x = conn(e.message); if (lang === 'en' || x !== e.message) return x; const w = trouble(e.trouble); return `${w[0].toLocaleUpperCase(lang)}${w.slice(1)}.`; };
let notify: ((title: string, body: string) => void) | null = null, own: Ask | null = null, platform = '', bell: Bell | null = null, ring: ((how: 'look' | 'ask' | 'settings') => Promise<Bell | null>) | null = null, madeUp: (() => Promise<Ask>) | null = null;
/** Goes to the made up apps or back to the user's own. */
async function demo(on: boolean): Promise<void> {
  if (!own || !madeUp) return;
  ask = on ? await madeUp() : own; Object.assign(see, { app: null, page: on ? 'today' : 'connections', store: '', country: '', stars: '', review: '' }); location.hash = see.page;
  if (on) await visit(); await load(); el('main').scrollTop = 0;
}
let toasted = 0;
/** A popover, so it also shows above an open dialog. */
const toast = (s: string) => { const x = el('toast'); clearTimeout(toasted); x.hidePopover(); x.textContent = s; x.showPopover(); toasted = setTimeout(() => x.hidePopover(), 3500) as unknown as number; };
/** The app's own icon, or its first letter until a store gives one. */
const face = (id: number): string => { const i = iconOf(data, id); return i ? `<img src="${esc(i)}" alt="">` : esc([...appName(id)][0]?.toLocaleUpperCase(lang)); };
const PRIVACY = 'https://yulewiz.github.io/appano/privacy.html';
const tile = (id: number) => `<div class="tile" aria-hidden="true">${face(id)}</div>`;
const appName = (id: number) => data.apps.find((a) => a.id === id)?.name ?? '';
const keyOf = (l: VersionLine): string => [l.release.store, l.release.productId, l.release.platform, l.release.version].join('|');
const cardButton = (l: VersionLine): string => `<button class="btn soft" data-card="${esc(keyOf(l))}">${t('cardOpen')}</button>`;
const trouble = (x: string) => t(`e${x[0].toUpperCase()}${x.slice(1)}` as Key);
const TONE: Record<string, [string, string]> = { preparing: ['--grey', 'wait'], submitted: ['--a', 'wait'], in_review: ['--a', 'wait'], rejected: ['--bad', 'no'], approved: ['--good', 'wait'], live: ['--good', ''], rolling_out: ['--good', 'wait'], halted: ['--bad', 'no'], replaced: ['--grey', ''], unknown: ['--grey', 'wait'] };
const state = (s: string) => `<span class="state ${TONE[s][1]}" style="--c:var(${TONE[s][0]})">${t(s as Key)}</span>`;

/** Yesterday: today is never complete. */
const lastDay = () => shift(dayOf(new Date(data.now)), -1);

function chart(id: string, s: Series[], before?: (number | null)[]): string {
  const marks = releaseDays(data, see.app).filter((m) => !see.store || see.page !== 'downloads' || m.store === see.store).map((m) => ({ day: m.day, label: `${m.label}, ${storeName(m.store)}`, key: keyOf(m.line) }));
  charts.push({ id, input: { series: s, names: s.map((x) => storeName(x.store)), before, marks, say } });
  return `<div class="legend">${s.map((x) => `<span><i style="background:var(--${inkOf(x.store)})"></i>${esc(storeName(x.store))}</span>`).join('')}${before ? `<span><i class="line" style="background:var(--grey)"></i>${t('previous')}</span>` : ''}${marks.length ? `<span><i class="up"></i>${t('release')}</span>` : ''}</div>
<div class="chart" id="${id}"><svg role="img" aria-label="${t('total')}"></svg><div class="tip"></div></div>${s.some((x) => x.whole < x.days.at(-1)!) ? `<p class="note">${t('chartNote')}</p>` : ''}`;
}
const mini = (v: number[]) => { const m = Math.max(1, ...v), w = 112 / v.length; return `<svg width="112" height="34" aria-hidden="true">${v.map((x, i) => `<rect x="${i * w}" y="${34 - (x / m) * 32}" width="${w * 0.75}" height="${(x / m) * 32}" rx="1.5" fill="var(--a)"/>`).join('')}</svg>`; };
/** Why there is no chart: a field is missing, or the stores have simply not given a day yet. */
const whyEmpty = () => t(data.syncs.some((y) => y.capability === 'installs') && !data.syncs.some((y) => y.capability === 'installs' && y.trouble === 'missing') ? 'noDownloadsYet' : 'noDownloadsNote');
const empty = (b: string, p: string) => `<div class="empty">${icon(ICON.connections, 34)}<b>${b}</b><p>${p}</p><button class="btn" data-page="connections">${t('connections')}</button></div>`;
const seg = () => `<div class="seg" role="group">${[7, 30, 90].map((n) => `<button data-span="${n}" aria-pressed="${see.span === n}">${t('days', { n })}</button>`).join('')}</div>`;

/** The little sign in front of it: the country, the number, or what kind of record. */
const plate = (m: Moment): string => { const x = m.kind === 'place' ? m.country.slice(0, 3) : m.kind === 'first' ? '1' : m.kind === 'total' ? num(m.count) : m.kind === 'review' ? '★' : ''; return `<i class="plate" aria-hidden="true"${x.length > 2 ? ` data-long="${x.length}"` : ''}>${x ? esc(x) : icon(m.kind === 'week' ? '<path d="M4 20V13M9.3 20V9M14.7 20V11M20 20V4"/>' : '<path d="M12 20V5M6 11l6-6 6 6"/>', 22)}</i>`; };
const range = (a: string, b: string): string => (a === b ? date(a) : `${date(a)} – ${date(b)}`);
/** What came while the user was away. Nothing on the very first visit. */
function away(): string {
  const s = since(data, see.app); if (!s) return '';
  const waiting = new Set(tasks(data, see.app).flatMap((x) => ('line' in x ? [keyOf(x.line)] : [])));
  const see_ = (page: Page, extra = '') => `<button class="btn soft" data-page="${page}"${extra}>${t('see')}</button>`, review = (r: { store: string; id: string }) => see_('reviews', ` data-stars="all" data-review="${esc(`${r.store}|${r.id}`)}"`);
  const rows: [number, string, string, string][] = [
    // What waits for the user has its own list below.
    ...s.states.filter((x) => !waiting.has([x.store, x.productId, x.platform, x.version].join('|'))).map((x): [number, string, string, string] => { const l = outNow(lines(data, x.appId)).find((y) => keyOf(y) === [x.store, x.productId, x.platform, x.version].join('|')); return [x.appId, t(STATE_SAID[x.state], { a: appName(x.appId), v: x.version }), `${storeName(x.store)}, ${date(x.at)} ${say.time(x.at)}`, l ? cardButton(l) : see_('versions')]; }),
    ...s.changed.map((x): [number, string, string, string] => [x.appId, t('tChanged', { a: appName(x.appId) }), `${x.was.rating === x.review.rating ? t('wordsTo', { y: x.review.rating }) : t('starsTo', { x: x.was.rating, y: x.review.rating })}. ${x.review.body}`, review(x.review)]),
    ...s.reviews.map((x): [number, string, string, string] => [x.appId, t('tStars', { a: appName(x.appId), n: x.rating }), `${x.title ? `${x.title}: ` : ''}${x.body}`, review(x)]),
    ...s.downloads.map((x): [number, string, string, string] => [x.appId, t('sinceDown', { a: appName(x.appId), n: x.value }), `${storeName(x.store)}, ${range(x.first, x.last)}`, see_('downloads', ` data-pick="${x.appId}"`)]),
    ...s.moments.map((x): [number, string, string, string] => [x.appId, said(x), `${storeName(x.store)}, ${date(x.day)}`, '']),
  ], ago = say.ago(s.from, data.now);
  return `<h2>${t('sinceTitle')}<small>${ago}</small></h2>${rows.length ? `<ul class="rows">${rows.slice(0, 8).map(([a, b, p, k]) => `<li>${tile(a)}<div><b>${esc(b)}</b><p class="two">${esc(p)}</p></div>${k}</li>`).join('')}</ul>${rows.length > 8 ? `<p class="note" style="margin-top:10px">${t('sinceMore', { n: rows.length - 8 })}</p>` : ''}` : `<p class="note">${t('sinceNone')}</p>`}`;
}
/** How many of them fit without scrolling past everything else. */
const FEW = 10, RANK: Moment['kind'][] = ['first', 'week', 'day', 'total', 'review', 'place'];
function firsts(): string {
  const shown = data.products.filter((p) => (see.app === null || p.appId === see.app) && (!see.store || p.store === see.store) && data.history.days.some((d) => d.store === p.store && d.productId === p.id));
  const all = moments(data).filter((m) => shown.some((p) => p.store === m.store && p.id === m.productId)), start = data.history.days.filter((d) => shown.some((p) => p.store === d.store && p.id === d.productId)).map((d) => d.day).sort()[0]; if (!all.length || !start) return '';
  // The big ones come first: every new country would push them out of sight.
  const few = new Set([...all].sort((x, y) => RANK.indexOf(x.kind) - RANK.indexOf(y.kind)).slice(0, FEW));
  const list = all.filter((m) => see.firsts || few.has(m)).map((m) => `<li>${plate(m)}<div><b>${esc(said(m))}</b><span>${data.apps.length > 1 && see.app === null ? `${esc(appName(m.appId))}, ` : ''}${storeName(m.store)}, ${m.kind === 'week' ? range(m.day, shift(m.day, 6)) : date(m.day)}</span></div></li>`).join('');
  return `<h2>${t('firsts')}</h2><ul class="firsts">${list}</ul>${all.length > FEW ? `<div class="line"><button class="btn soft" id="firsts" aria-expanded="${see.firsts}">${see.firsts ? t('showLess') : t('showAll', { n: all.length })}</button></div>` : ''}<p class="note" style="margin-top:10px">${shown.every((p) => complete(data, p)) ? t('firstsAll') : t('firstsFrom', { d: date(start) })}</p>`;
}

/** In the place of a number nobody knows yet. */
const NONE = '–';
const PAGE: Record<Page, () => { body: string; tools?: string }> = {
  today() {
    const list = tasks(data, see.app).map((x): [number, string, string, string] => {
      if (x.kind === 'reviews') return [x.app.id, t('tReviews', { a: x.app.name, n: x.count }), t('worst', { n: x.worst }), `<button class="btn soft" data-page="reviews" data-pick="${x.app.id}">${t('see')}</button>`];
      if (x.kind === 'connection') return [0, t('tConn', { s: x.whole ? storeName(x.product.store) : `${storeName(x.product.store)}, ${t(`${x.sync.capability}_` as Key)}` }), trouble(x.sync.trouble!), `<button class="btn soft" data-page="connections">${t('see')}</button>`];
      const s = storeName(x.line.product.store), k = { rejected: 'tRejected', approved: 'tApproved', halted: 'tHalted' }[x.kind] as Key;
      return [x.line.app.id, `${t(k, { a: x.line.app.name, v: x.line.release.version })}, ${s}`, t(`${x.kind}Note` as Key, { s: deskName(x.line.product.store) }), `<a class="btn soft" target="_blank" rel="noreferrer" href="${HOME[x.line.product.store] ?? '#'}">${t('open')}</a>`];
    });
    const all = lines(data, null), rows = data.apps.filter((a) => see.app === null || a.id === see.app).map((a) => {
      const way = onTheWay(all.filter((l) => l.app.id === a.id)), w = period(data, a.id, see.span);
      return `<tr data-app="${a.id}"><td><div class="who">${tile(a.id)}<div><b>${esc(a.name)}</b><small>${data.products.filter((p) => p.appId === a.id).map((p) => storeName(p.store)).join(', ')}</small></div></div></td>
<td>${way.length ? way.map((l) => `<div class="way">${state(l.release.state)}<small>${esc(l.release.version)}, ${storeName(l.product.store)}</small></div>`).join('') : `<span class="note">${t('noWay')}</span>`}</td><td class="n">${w && w.total !== null ? `<b>${num(w.total)}</b><small>${range(w.days[0]!, w.days.at(-1)!)}</small>` : `<span class="note">${t(w ? 'notYet' : 'notGiven')}</span>`}</td><td class="wide">${w ? mini(w.days.map((_, i) => sum(w.now.map((s) => s.values[i])))) : ''}</td></tr>`;
    });
    const s = period(data, see.app, see.span)?.now ?? [];
    return { tools: s.length ? seg() : '', body: `${away()}<h2>${t('waiting')}</h2>${list.length ? `<ul class="rows">${list.map(([a, b, p, k]) => `<li>${a ? tile(a) : `<div class="tile plug" aria-hidden="true">${icon(ICON.connections, 26)}</div>`}<div><b>${esc(b)}</b><p>${esc(p)}</p></div>${k}</li>`).join('')}</ul>` : `<p class="note">${t('nothing')}</p>`}
<h2>${see.app === null ? t('apps', { n: data.apps.length }) : esc(appName(see.app))}</h2><div class="scroll"><table class="tb-apps"><thead><tr><th>${t('app')}</th><th>${t('onWay')}</th><th class="n">${t('downloads')}</th><th class="wide">${t('days', { n: see.span })}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
<h2>${t('downloads')}</h2>${s.length ? chart('c1', s) : empty(t('noDownloads'), whyEmpty())}` };
  },
  versions() {
    const all = lines(data, see.app), way = onTheWay(all), STEPS = ['preparing', 'submitted', 'in_review', 'approved', 'live'] as const;
    const row = (l: VersionLine) => { const s = l.release.state, at = s === 'rejected' ? 2 : STEPS.indexOf(s as any); return `<li style="align-items:start">${tile(l.app.id)}<div><b>${esc(l.app.name)} ${esc(l.release.version)}, ${storeName(l.product.store)}</b><p>${l.since ? t('sinceFor', { s: t(s as Key), t: say.span(Date.parse(data.now) - Date.parse(l.since)) }) : t(s as Key)}${((u) => (u && (s === 'submitted' || s === 'in_review') ? `. ${t('usual', { n: u.of, t: say.span(u.middle) })}` : ''))(usualReview(data, l))}</p>
<ol class="steps" style="--c:var(${TONE[s][0]})">${STEPS.map((x, i) => `<li class="${i < at ? 'past' : i === at ? 'now' : ''}">${t(i === at ? (s as Key) : x)}</li>`).join('')}</ol></div><a class="btn soft" target="_blank" rel="noreferrer" href="${HOME[l.product.store] ?? '#'}">${t('open')}</a></li>`; };
    const share = (l: VersionLine) => (l.release.rollout === undefined || l.release.rollout === null ? `<span class="note">${t('playShare')}</span>` : `<div class="share"><div><i style="width:${l.release.rollout}%"></i></div><span>${l.release.rollout >= 100 ? t('wholeNote') : t('shareNote', { n: l.release.rollout })}</span></div>`);
    const out = (l: VersionLine): string => { const d = released(data, l.release); return d ? date(d.day) : ''; };
    const old = all.filter((l) => !way.includes(l) && !IN_STORE.includes(l.release.state)).sort((a, b) => (b.release.createdAt ?? '').localeCompare(a.release.createdAt ?? '') || byVersion(b.release.version, a.release.version));
    return { body: `<h2>${t('onWay')}</h2>${way.length ? `<ul class="rows">${way.map(row).join('')}</ul>` : `<p class="note">${t('noVersions')}</p>`}
<h2>${t('inStore')}</h2><div class="scroll"><table class="tb-now"><thead><tr><th>${t('app')}</th><th>${t('store')}</th><th class="n">${t('version')}</th><th>${t('share')}</th><th></th></tr></thead><tbody>${inStore(all).map((l) => `<tr><td><div class="who">${tile(l.app.id)}<b>${esc(l.app.name)}<span class="v"> ${esc(l.release.version)}</span></b></div></td><td>${storeName(l.product.store)}</td><td class="n"><b>${esc(l.release.version)}</b></td><td>${share(l)}</td><td class="n">${cardButton(l)}</td></tr>`).join('')}</tbody></table></div>
${old.length ? `<h2>${t('history')}</h2><div class="scroll"><table class="tb-old"><thead><tr><th>${t('version')}</th><th>${t('store')}</th><th>${t('day_')}</th><th></th><th></th></tr></thead><tbody>${old.map((l) => `<tr><td><b>${esc(l.app.name)} ${esc(l.release.version)}</b></td><td>${storeName(l.product.store)}</td><td>${out(l)}</td><td>${state(l.release.state)}</td><td class="n">${l.release.state === 'replaced' ? cardButton(l) : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}` };
  },
  downloads() {
    const stores = downloads(data, see.app, [lastDay()]).map((s) => s.store);
    if (!stores.length) return { body: empty(t('noDownloads'), whyEmpty()) };
    if (see.store && !stores.includes(see.store)) see.store = '';
    // The countries of the longest period on this page, counted back from the same day as the numbers below.
    const all = countries(data, see.app, period(data, see.app, 90)?.days ?? days(lastDay(), 90), see.store); if (see.country && !all.some((x) => x.country === see.country)) see.country = '';
    const w = period(data, see.app, see.span, see.store, see.country), span = w?.days ?? days(lastDay(), see.span), s = w?.now ?? [], daily = w ? w.days.map((_, i) => sum(w.now.map((x) => x.values[i]))) : [];
    const list = countries(data, see.app, span, see.store), rest = sum(list.slice(10).map((x) => x.value)), most = Math.max(1, ...list.map((x) => x.value), rest), whole_ = sum(list.map((x) => x.value));
    const bar = (a: string, v: number) => `<li><span>${esc(a)}</span><div><i style="width:${(v / most) * 100}%"></i></div><b>${num(v)}<small>${t('percent', { n: num((v / whole_) * 100) })}</small></b></li>`;
    return { tools: seg(), body: `<div class="filters">${stores.length < 2 ? '' : `<div class="chips"><button data-store="" aria-pressed="${!see.store}">${t('allStores')}</button>${stores.map((x) => `<button data-store="${x}" aria-pressed="${see.store === x}">${storeName(x)}</button>`).join('')}</div>`}
<select id="country" aria-label="${t('countries')}"><option value="">${t('allCountries')}</option>${all.map((x) => `<option value="${esc(x.country)}" ${see.country === x.country ? 'selected' : ''}>${esc(place(x.country))}</option>`).join('')}</select><label><button class="switch" role="switch" aria-checked="${see.previous}" id="previous" aria-label="${t('previous')}"></button>${t('previous')}</label></div>
${w ? `<div class="stats"><div><span>${t('total')}</span><strong>${w.total === null ? NONE : num(w.total)}</strong><i>${w.total === null ? t('notYet') : w.earlier === null ? '' : t(w.same ? 'before' : 'beforeSame', { n: see.span, m: num(w.earlier) })}</i></div><div><span>${t('average')}</span><strong>${w.average === null ? NONE : num(w.average, 1)}</strong><i>${w.total === null ? '' : t('best', { n: Math.max(...daily) })}</i></div><div><span>${t('lastIn')}</span><strong>${date(w.last)}</strong><i>${w.late.length ? w.late.map((x) => t('lateStore', { s: storeName(x.store), d: date(x.last) })).join('<br>') : t('lastNote')}</i></div><div><span>${t('countries')}</span><strong>${num(list.length)}</strong></div></div>` : ''}
${s.length ? chart('c1', s, see.previous && w && w.before.some((x) => x !== null) ? w.before : undefined) : ''}
${list.length && !see.country ? `<h2>${t('countries')}</h2><ul class="bars">${list.slice(0, 10).map((x) => bar(place(x.country), x.value)).join('')}${rest ? bar(t('other'), rest) : ''}</ul>` : ''}${see.country ? '' : firsts()}` };
  },
  reviews() {
    const all = reviews(data, see.app); if (see.stars === 'changed' && !all.some((r) => data.changes.some((c) => c.store === r.store && c.productId === r.productId && c.id === r.id))) see.stars = '';
    const show = see.stars || (all.some((r) => !r.reply) ? 'open' : 'all'), before = (r: typeof all[number]) => data.changes.filter((c) => c.store === r.store && c.productId === r.productId && c.id === r.id).at(-1), list = all.filter((r) => (show === 'open' ? !r.reply : show === 'changed' ? before(r) : show === 'low' ? r.rating <= 3 : true)), one = list.find((r) => `${r.store}|${r.id}` === see.review) ?? list[0], stars = (n: number) => `<span class="stars" role="img" aria-label="${t('stars', { n })}">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>`;
    const app = (r: typeof all[number]) => appName(data.products.find((p) => p.store === r.store && p.id === r.productId)!.appId), meta = (r: typeof all[number]) => `<div class="meta">${stars(r.rating)}<span>${esc(app(r))}</span><span>${storeName(r.store)}</span>${r.place ? `<span>${esc(place(r.place))}</span>` : ''}<span>${date(r.at)}</span></div>`;
    // What comes after the words: how it was before, and the answer. Next to the list on a computer, inside it on a phone.
    const c = one && before(one), rest = !one ? '' : `${c ? `<h3>${t('wasUntil', { d: date(c.at) })}</h3><p class="was">${stars(c.rating)} ${esc([c.title, c.body].filter(Boolean).join(': '))}</p>` : ''}${one.reply ? `<h3>${t('yourReply')}</h3><p class="reply">${esc(one.reply.body)}</p>` : `<a class="btn" target="_blank" rel="noreferrer" href="${HOME[one.store] ?? '#'}">${t('replyThere', { s: deskName(one.store) })}</a>`}`;
    return { body: `<div class="filters"><div class="chips">${([['open', 'open_'], ['all', 'everything'], ['low', 'low'], ...(all.some(before) ? [['changed', 'changedChip'] as const] : [])] as const).map(([v, k]) => `<button data-stars="${v}" aria-pressed="${show === v}">${t(k)}</button>`).join('')}</div></div>
${one ? `<div class="split"><ul>${list.map((r) => `<li><button data-review="${esc(`${r.store}|${r.id}`)}" aria-pressed="${r === one}">${r.title ? `<b>${esc(r.title)}</b>` : ''}${meta(r)}<p>${esc(r.body)}</p></button>${r === one ? `<div class="more">${rest}</div>` : ''}</li>`).join('')}</ul><div class="one"><h2>${esc(one.title || app(one))}</h2>${meta(one)}<blockquote>${esc(one.body)}</blockquote>${rest}</div></div>` : `<p class="note">${t('noReviews')}</p>`}
${data.products.some((p) => p.store === 'google-play') ? `<p class="note" style="margin-top:26px">${t('playWeek')}</p>` : ''}` };
  },
  connections() {
    const source = (s: Data['sources'][number]) => { const k = data.kinds.find((x) => x.id === s.connector), own = data.products.filter((p) => p.sourceId === s.id), gap = data.syncs.some((y) => y.trouble === 'missing' && own.some((p) => p.id === y.productId && p.store === y.store)); return `<li><div><b>${esc(k?.name ?? s.connector)}</b><p class="note">${own.map((p) => esc(p.name)).join(', ')}</p>${s.trouble && !own.length ? `<p class="bad">${trouble(s.trouble)}</p>` : ''}</div><div class="line" style="margin:0">${k?.fields.some((f) => f.optional) ? `<button class="btn${gap ? '' : ' soft'}" data-fill="${s.id}">${t(gap ? 'complete' : 'edit')}</button>` : ''}<button class="btn soft" data-drop="${s.id}">${t('disconnect')}</button></div><div class="can">${(k?.capabilities ?? []).map((c) => { const mine = data.syncs.filter((y) => y.capability === c && own.some((p) => p.id === y.productId && p.store === y.store)), x = mine.find((y) => y.trouble && y.trouble !== 'missing') ?? mine.find((y) => y.trouble) ?? [...mine].sort((a, b) => (a.okAt ?? '').localeCompare(b.okAt ?? ''))[0], name = t(`${c}_` as Key); return !x || (!x.trouble && !x.okAt) ? `<span class="off">${name}</span>` : x.trouble === 'missing' ? `<span class="off">${name}, ${t('capMissing')}</span>` : x.trouble ? `<span class="bad">${name}: ${trouble(x.trouble)}</span>` : `<span>${name}, ${say.ago(x.okAt!, data.now)}</span>`; }).join('')}</div>${s.connector === 'google-play' && data.syncs.some((y) => y.capability === 'installs' && y.trouble === 'permission' && own.some((p) => p.id === y.productId && p.store === y.store)) ? `<p class="note" style="grid-column:1/-1">${t('playRight')}</p>` : ''}</li>`; };
    if (data.demo) return { body: '' };
    const look = !data.sources.length && madeUp ? `<div class="line" style="margin:0 0 26px"><button class="btn soft" data-demo="on">${t('demoTry')}</button></div>` : '';
    const hand = phone() ? `<div class="line" style="margin:0 0 12px"><button class="btn${data.sources.length ? ' soft' : ''}" data-hand="in">${t('handIn')}</button></div>` : platform === 'macos' && data.sources.length ? `<div class="line" style="margin:0 0 26px"><button class="btn soft" data-hand="over">${t('handOver')}</button></div>` : '';
    return { body: `${hand}${look}${bellPart()}${data.sources.length ? `<h2>${t('connected')}</h2><ul class="links">${data.sources.map(source).join('')}</ul>` : ''}<h2>${t('connect')}</h2><ul class="links">${data.kinds.map((k) => `<li><div><b>${esc(k.name)}</b><p class="note">${t('needs', { l: k.fields.filter((f) => !f.optional).map((f) => conn(f.label)).join(', ') })}</p></div><button class="btn" data-connect="${k.id}">${t('connect')}</button><div class="can">${k.capabilities.map((c) => `<span class="off">${t(`${c}_` as Key)}</span>`).join('')}</div></li>`).join('')}</ul><p class="note" style="margin-top:18px">${t('readOnly')} <a target="_blank" rel="noreferrer" href="${PRIVACY}">${t('privacy')}</a></p>` };
  },
};

/** Android draws the page under its bars and only knows here how high they are (MainActivity.kt). `dark`: what is under the clock. */
interface Edges { sizes(): string; dark(yes: boolean): void }
const edges = (globalThis as { appanoEdges?: Edges }).appanoEdges;
function fitEdges(): void { if (!edges) return; const [top, low] = edges.sizes().split(' '); document.documentElement.style.setProperty('--top', `${top}px`); document.documentElement.style.setProperty('--low', `${low}px`); }
addEventListener('appano-edges', fitEdges); fitEdges();
/** Android's back button: first the sheet closes, then the first page comes, then the phone leaves Appano. */
if (edges) (globalThis as { appanoBack?: () => boolean }).appanoBack = () => {
  const d = el<HTMLDialogElement>('dialog'); if (d.open) { d.close(); return true; }
  if (see.page === 'today' || !data?.sources.length) return false;
  location.replace('#today'); return true;
};

function render(): void {
  charts = [];
  if (see.app !== null && !data.apps.some((a) => a.id === see.app)) see.app = null;
  const page = data.sources.length ? see.page : 'connections', waiting = { reviews: reviews(data, see.app).filter((r) => !r.reply).length, versions: tasks(data, see.app).filter((x) => 'line' in x).length } as Partial<Record<Page, number>>, f = freshness(data, see.app), { body, tools } = PAGE[page]();
  el('rail').innerHTML = `<button class="tile all" data-pick="" aria-pressed="${see.app === null}" aria-label="${t('all')}" title="${t('all')}">${icon(ICON.all, 24)}</button>${data.apps.map((a) => `<button class="tile" data-pick="${a.id}" aria-pressed="${see.app === a.id}" aria-label="${esc(a.name)}" title="${esc(a.name)}">${face(a.id)}</button>`).join('')}`;
  const link = (p: Page) => `<a href="#${p}" ${p === page ? 'aria-current="page"' : ''}>${icon(ICON[p], 22)}<span>${t(p)}</span>${waiting[p] ? `<em>${waiting[p]}</em>` : ''}</a>`;
  document.documentElement.classList.toggle('empty-board', !data.sources.length);
  el('nav').innerHTML = `<header><b>${see.app === null ? t('all') : esc(appName(see.app))}</b><span>${see.app === null ? t('apps', { n: data.apps.length }) : ''}</span></header>${data.sources.length ? PAGES.map(link).join('') : ''}<div class="low">${link('connections')}</div>`;
  el('main').innerHTML = `<div><div class="head"><div class="sign">${icon(ICON[page], 30)}</div><h1>${data.sources.length ? t(page) : t('firstTitle')}</h1>${tools ?? ''}</div>
<div class="fresh">${data.sources.length ? `<span>${f.oldest ? t('fresh', { t: say.ago(f.oldest, data.now) }) : t('never')}</span><button id="refresh" ${busy ? 'disabled' : ''}>${t(busy ? 'refreshing' : 'refresh')}</button>${f.broken && page !== 'connections' ? `<button class="bad" data-page="connections">${t('broken', { n: f.broken })}</button>` : ''}` : `<span>${t('firstNote')}</span>`}</div>${page === 'today' ? bellAsk() : ''}${data.demo ? `<div class="made"><span>${t('demoNote')}</span><button class="btn" data-demo="off">${t('demoLeave')}</button></div>` : ''}${body}</div>`;
  for (const c of charts) draw(el(c.id), c.input);
  edges?.dark(matchMedia('(prefers-color-scheme: dark)').matches || el('rail').offsetHeight > 0);
}

const phone = (): boolean => platform === 'ios' || platform === 'android';
const NO_BELL = 'appano.noBell';
/** News while Appano is closed: whether the phone lets it speak, and when it last looked. */
async function rings(how: 'look' | 'ask' | 'settings' | 'no'): Promise<void> {
  if (how === 'no') localStorage.setItem(NO_BELL, '1'); else if (ring) bell = await ring(how);
  if (data) render();
}
/** Asked once on the first page, after there is something to tell. It stays on the connections page. */
const bellAsk = (): string => (bell?.state === 'ask' && data.sources.length && !data.demo && !localStorage.getItem(NO_BELL) ? `<div class="made bell"><span>${t('bellAsk')}</span><div><button class="btn" data-bell="ask">${t('bellYes')}</button><button class="btn quiet" data-bell="no">${t('bellNo')}</button></div></div>` : '');
function bellPart(): string {
  if (!bell || !data.sources.length) return '';
  const [note, button] = bell.state === 'ask' ? [t('bellNote'), `<button class="btn" data-bell="ask">${t('bellYes')}</button>`] : bell.state === 'off' ? [t('bellOff'), `<button class="btn soft" data-bell="settings">${t('bellSettings')}</button>`]
    : bell.may ? [`${t('bellOn')} ${bell.at ? t('bellAt', { t: say.ago(new Date(bell.at).toISOString(), new Date().toISOString()) }) : t('bellNever')}`, ''] : [t(platform === 'android' ? 'bellMayDroid' : 'bellMay'), `<button class="btn soft" data-bell="settings">${t('bellSettings')}</button>`];
  return `<h2>${t('bellTitle')}</h2><ul class="links bells"><li><p class="note">${note}</p>${button}</li></ul>`;
}

async function load(): Promise<void> { data = await ask('/api/board'); render(); }
/** A phone that has put Appano away: there the native side looks for news, see src/desk/alone.ts. */
const asleep = (): boolean => phone() && document.hidden;
/** On a phone the page has no focus until the first tap, being on the screen is enough. */
const looking = (): boolean => (phone() ? !document.hidden : document.hasFocus());
async function refresh(force: boolean): Promise<void> {
  if (busy) { again = again === true || force; return; }
  if (asleep() && !force) return;
  busy = true; render();
  const before = data;
  try {
    try { const r = await ask('/api/sync', { force }) as Report; if (force) toast(result(r)); } catch (e) { toast(why(e)); }
    if (looking()) await visit();
    busy = false; await load(); tell(before);
  } catch (e) { busy = false; render(); toast(why(e)); } finally {
    // Whatever went wrong, what was asked for in the meantime is done.
    if (again !== null) { const f = again; again = null; await refresh(f); }
  }
}
/** Asked for while the stores were still answering: `true` when it was the user who asked. */
let again: boolean | null = null;
/** What a refresh brought, in one line. A field that is simply not filled in is no failure. */
function result(r: Report): string {
  const bad = r.trouble.filter((x) => x.trouble !== 'missing'); if (!bad.length) return t('done');
  const kind = data.kinds.find((k) => k.id === bad[0].store), w = `${kind?.name ?? storeName(bad[0].store)}: ${trouble(bad[0].trouble)}`;
  return t(r.read ? 'refreshSome' : 'refreshNone', { w });
}
/** Says once what changed since the last look. */
function tell(before: Data): void {
  if (notify) for (const x of news(before, data)) { const { title, body } = told(x); notify(title, body); }
}

const field = (f: Field): string => `<label for="f-${f.key}">${esc(conn(f.label))}${f.optional ? ` <span class="note">${t('optional')}</span>` : ''}</label><input id="f-${f.key}" name="${f.key}" ${f.kind === 'file' ? 'type="file"' : `type="text"${f.kind === 'number' ? ' inputmode="numeric"' : ''} autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"`} ${f.optional ? '' : 'required'}>${f.help ? `<p class="note">${esc(conn(f.help))}</p>` : ''}`;
function fill(id: number): void {
  const s = data.sources.find((x) => x.id === id)!, k = data.kinds.find((x) => x.id === s.connector)!, d = el<HTMLDialogElement>('dialog'), list = k.fields.filter((f) => f.optional && !f.secret);
  d.className = '';
  d.innerHTML = `<h2 id="dialog-title">${esc(k.name)}</h2><form>${list.map(field).join('')}<div class="line"><button class="btn">${t('save')}</button><button class="btn soft" type="button" data-close>${t('cancel')}</button></div></form>`;
  const form = d.querySelector('form')!, value = (f: Field) => form.elements.namedItem(f.key) as HTMLInputElement;
  for (const f of list) value(f).value = s.fields[f.key] ?? '';
  form.onsubmit = async (e) => { e.preventDefault(); await ask('/api/fields', { id, values: Object.fromEntries(list.map((f) => [f.key, value(f).value])) }); d.close(); await refresh(false); };
  d.showModal();
}
function connect(k: Kind): void {
  const d = el<HTMLDialogElement>('dialog');
  d.className = '';
  d.innerHTML = `<h2 id="dialog-title">${esc(k.name)}</h2><ol>${k.steps.map((s) => `<li>${esc(conn(s))}</li>`).join('')}</ol><form>${k.fields.map(field).join('')}<p class="note" style="margin-top:14px">${t('readOnly')}</p><p class="bad" role="alert"></p><div class="line"><button class="btn">${t('connect')}</button><button class="btn soft" type="button" data-close>${t('cancel')}</button></div></form>`;
  const form = d.querySelector('form')!, go = form.querySelector<HTMLButtonElement>('.btn')!, bad = form.querySelector('.bad')!;
  form.onsubmit = async (e) => {
    e.preventDefault(); go.disabled = true; go.textContent = t('checking'); bad.textContent = '';
    try {
      const values: Record<string, string> = {};
      for (const f of k.fields) { const i = form.elements.namedItem(f.key) as HTMLInputElement; values[f.key] = f.kind === 'file' ? (await i.files?.[0]?.text()) ?? '' : i.value.trim(); }
      await ask('/api/connect', { connector: k.id, values }); d.close(); see.page = 'today'; location.hash = 'today'; await load(); void refresh(false);
    } catch (x) { bad.textContent = why(x); }
    go.disabled = false; go.textContent = t('connect');
  };
  d.showModal();
}
/** On the Mac: the code first, then the locked file goes out over AirDrop, as often as needed. */
async function send(anyway = false): Promise<void> {
  const d = el<HTMLDialogElement>('dialog'); let got: { code?: string; strong?: string[] };
  try { got = await ask('/api/hand-over', { anyway }); } catch (e) { return toast(why(e)); }
  const title = `<h2 id="dialog-title">${t('handOver')}</h2>`, line = (go: string, close: string, first = true) => { const b = [`<button class="btn${first ? '' : ' soft'}" type="button" data-go>${go}</button>`, `<button class="btn${first ? ' soft' : ''}" type="button" data-close>${close}</button>`]; return `<div class="line">${(first ? b : b.reverse()).join('')}</div>`; };
  d.className = ''; if (d.open) d.close();
  if (!got.code) d.innerHTML = `${title}<p>${t('handStrong', { s: esc(got.strong!.join(', ')) })}</p><p class="note">${t('handStrongHow')}</p>${line(t('handAnyway'), t('cancel'), false)}`;
  else d.innerHTML = `${title}<p>${t('handOverHow')}</p><div class="code" aria-label="${esc([...got.code].join(' '))}">${esc(got.code)}</div><p class="note">${t('handOverNote')} ${t('handDroid')} <button type="button" class="text" data-show>${t('handShow')}</button></p><p class="bad" role="alert"></p>${line(t('handSend'), t('close'))}`;
  const go = async (path: string): Promise<void> => { try { await ask(path, {}); } catch (e) { d.querySelector('.bad')!.textContent = why(e); } };
  d.querySelector<HTMLButtonElement>('[data-go]')!.onclick = () => void (got.code ? go('/api/hand-send') : send(true));
  const show = d.querySelector<HTMLButtonElement>('[data-show]'); if (show) show.onclick = () => void go('/api/hand-show');
  d.showModal();
}
/** The rest of a file from the Mac is not wanted any more. */
const enough = (): void => void ask('/api/hand-done', {});
/** On the phone. `here`: the system already gave us the file. */
function receive(here: boolean): void {
  // A second file takes the place of the first one: closing the old window must not throw the new file away.
  const d = el<HTMLDialogElement>('dialog'); d.removeEventListener('close', enough); if (d.open) d.close();
  d.className = ''; d.innerHTML = `<h2 id="dialog-title">${t('handIn')}</h2><p>${t(here ? 'handInHere' : platform === 'android' ? 'handInDroid' : 'handInHow')}</p><form>${here ? '' : `<label for="f-file">${t('handFile')}</label><input id="f-file" type="file" required>`}<label for="f-code">${t('handCode')}</label><input id="f-code" class="codein" type="text" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="40" placeholder="ABCD-EFGH-JKLM" required><p class="bad" role="alert"></p><div class="line"><button class="btn">${t('handGo')}</button><button class="btn soft" type="button" data-close>${t('cancel')}</button></div></form>`;
  const form = d.querySelector('form')!, go = form.querySelector<HTMLButtonElement>('.btn')!, bad = form.querySelector('.bad')!;
  const code = el<HTMLInputElement>('f-code');
  code.oninput = (e) => { const x = codeTyped(code.value, code.selectionStart ?? code.value.length, /^delete/.test((e as InputEvent).inputType ?? '')); code.value = x.value; code.setSelectionRange(x.caret, x.caret); };
  form.onsubmit = async (e) => {
    e.preventDefault(); go.disabled = true; go.textContent = t('checking'); bad.textContent = '';
    try {
      const f = here ? undefined : el<HTMLInputElement>('f-file').files?.[0], file = f ? btoa(Array.from(new Uint8Array(await f.arrayBuffer()), (x) => String.fromCharCode(x)).join('')) : undefined;
      const { kept, failed } = await ask('/api/hand-in', { code: el<HTMLInputElement>('f-code').value, file }) as { kept: number; failed: { name: string; which: string; trouble: string }[] };
      see.page = 'today'; location.hash = 'today'; await load(); void refresh(false);
      if (failed.length) { bad.innerHTML = `${t('handDone', { n: kept })} ${failed.map((x) => esc(`${x.name}${x.which ? ` (${x.which})` : ''}: ${trouble(x.trouble)}`)).join('. ')}. ${t('handSome')}`; d.addEventListener('close', enough, { once: true }); }
      // Another file may have come in the meantime: its window stays.
      else { if (form.isConnected) d.close(); toast(t('handDone', { n: kept })); }
    } catch (x) { bad.textContent = why(x); }
    go.disabled = false; go.textContent = t('handGo');
  };
  d.showModal();
}

const PLATFORM: Record<string, string> = { ios: 'iOS', mac_os: 'macOS', tv_os: 'tvOS', vision_os: 'visionOS', android: 'Android' };
/** Which version the open card is about, and whether its numbers are hidden. */
let shownCard = '', hide = false;
function showCard(key: string): void {
  const all = outNow(lines(data, null)), line = all.find((l) => keyOf(l) === key), d = el<HTMLDialogElement>('dialog'); if (!line) return;
  shownCard = key;
  const c = card(data, line), look: CardLook = { app: line.app.name, store: storeName(line.release.store), icon: iconOf(data, line.app.id), hide, say };
  const twins = all.filter((l) => l.app.id === line.app.id && l.release.version === line.release.version), day = c.released?.at ? new Date(c.released.at).toLocaleDateString('sv-SE') : c.released?.day ?? '';
  d.className = 'wide';
  d.innerHTML = `<div>${twins.length > 1 ? `<div class="chips">${twins.map((l) => `<button data-card="${esc(keyOf(l))}" aria-pressed="${l === line}">${storeName(l.release.store)}${twins.some((o) => o !== l && o.release.store === l.release.store) ? `, ${esc(PLATFORM[l.release.platform] ?? l.release.platform)}` : ''}</button>`).join('')}</div>` : ''}${cardPage(c, look)}</div><div class="side">
<div class="line between"><label><button class="switch" role="switch" aria-checked="${hide}" id="hide" aria-label="${t('hideNumbers')}"></button>${t('hideNumbers')}</label><button class="btn soft" id="copy">${t('copyPicture')}</button></div>
${notes(c, look, storeName)}<form class="line between"><label for="f-day">${t('day_')}</label><input id="f-day" type="date" value="${day}" max="${data.now.slice(0, 10)}"></form><div class="line"><button class="btn" data-close>${t('close')}</button></div></div>`;
  el('hide').onclick = () => { hide = !hide; showCard(key); };
  // Safari only lets a picture into the clipboard when it is promised inside the click.
  el('copy').onclick = () => { navigator.clipboard.write([new ClipboardItem({ 'image/png': picture(c, look) })]).then(() => toast(t('copied')), (e) => { console.error(e); toast(t('notCopied')); }); };
  const day_ = el<HTMLInputElement>('f-day');
  day_.onchange = async () => { if (day_.value && day_.value < '2008-07-10') return; await ask('/api/released', { store: line.release.store, productId: line.release.productId, platform: line.release.platform, version: line.release.version, day: day_.value }); await load(); if (d.open) showCard(key); };
  day_.form!.onsubmit = (e) => e.preventDefault();
  // Nothing to type here: the window itself gets the focus, not the first switch.
  if (!d.open) { d.showModal(); d.tabIndex = -1; d.focus(); }
}
function drop(id: number): void {
  const s = data.sources.find((x) => x.id === id)!, name = data.kinds.find((k) => k.id === s.connector)?.name ?? '', d = el<HTMLDialogElement>('dialog');
  d.className = ''; d.innerHTML = `<h2 id="dialog-title">${t('disconnect')}</h2><p>${esc(t('sure', { s: name }))}</p><div class="line"><button class="btn" id="yes">${t('disconnect')}</button><button class="btn soft" data-close>${t('cancel')}</button></div>`;
  d.showModal(); el('yes').onclick = async () => { try { await ask('/api/disconnect', { id }); } catch (e) { return toast(why(e)); } d.close(); await load(); };
}

document.addEventListener('click', (e) => {
  const b = (e.target as Element).closest<HTMLElement>('button,[data-app],[data-card]'); if (!b) return;
  const v = b.dataset;
  if (b.hasAttribute('data-close')) return el<HTMLDialogElement>('dialog').close();
  if (v.demo) { (b as HTMLButtonElement).disabled = true; return void demo(v.demo === 'on'); }
  if (v.bell) return void rings(v.bell as 'ask' | 'settings' | 'no');
  if (v.hand) return v.hand === 'in' ? receive(false) : void send();
  if (v.card) return showCard(v.card);
  if (v.connect) return connect(data.kinds.find((k) => k.id === v.connect)!);
  if (v.drop) return drop(Number(v.drop));
  if (v.fill) return fill(Number(v.fill));
  if (b.id === 'refresh') return void refresh(true);
  if (b.id === 'previous') see.previous = !see.previous;
  if (b.id === 'firsts') see.firsts = !see.firsts;
  if (v.pick !== undefined) see.app = v.pick ? Number(v.pick) : null;
  if (v.app) see.app = Number(v.app);
  if (v.span) see.span = Number(v.span);
  if (v.store !== undefined) see.store = v.store;
  if (v.stars) { see.stars = v.stars as typeof see.stars; see.review = ''; }
  if (v.review) see.review = v.review;
  // The tapped review opens where the finger is, whatever closes above it.
  if (v.review && !v.page) { const at = b.getBoundingClientRect().top; render(); const open = openReview(); if (open) { scrollBy(0, open.getBoundingClientRect().top - at); open.scrollIntoView({ block: 'nearest' }); } return; }
  if (v.page) { location.hash = v.page; see.page = v.page as Page; }
  if (b.closest('form,dialog')) return;
  render();
});
document.addEventListener('change', (e) => { const x = e.target as HTMLSelectElement; if (x.id === 'country') { see.country = x.value; render(); } });
const route = () => { const h = location.hash.slice(1) as Page; if (h in PAGE) see.page = h; };
const openReview = (): Element | null => document.querySelector('.split>ul li:has([aria-pressed=true])');
addEventListener('hashchange', () => { route(); render(); el('main').scrollTop = 0; scrollTo(0, 0); if (see.page === 'reviews' && see.review) openReview()?.scrollIntoView({ block: 'nearest' }); });
addEventListener('resize', () => { for (const c of charts) draw(el(c.id), c.input); });
if ('__TAURI__' in globalThis) {
  const desk = await (await import('../desk/shell.ts')).start({ refresh: (force) => void refresh(force), handed: () => void (async () => { if (data?.demo) await demo(false); receive(true); })(), words: Object.fromEntries(MENU.map((k) => [k, t(k)])) });
  document.documentElement.classList.add('shell', desk.platform);
  const safe = (f: Ask): Ask => (path, body) => f(path, body).catch((e) => { console.error(e); throw e instanceof ConnectorError ? e : new Error(t('error')); });
  platform = desk.platform; ask = own = safe(desk.ask); madeUp = async () => safe(await desk.demo()); notify = phone() ? null : desk.notify; ring = desk.ring;
} else setInterval(() => void refresh(false), 5 * 60_000);
/** Tells the desk that the user is looking, so it knows what "since the last look" means. */
async function visit(): Promise<void> { const { from } = await ask('/api/look', {}); if (data && from !== data.from) await load(); }
addEventListener('focus', () => void visit());
// A phone puts the page to sleep: coming back is the moment to look for news.
document.addEventListener('visibilitychange', () => { if (!document.hidden && data) { void visit().then(() => refresh(false)); void rings('look'); } });
// Started in the background is not a look: the focus event says when the user comes.
route(); if (looking()) await visit(); await load(); void refresh(false); void rings('look');
