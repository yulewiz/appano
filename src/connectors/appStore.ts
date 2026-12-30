import { ensure } from '../core/errors.ts';
import { twoLetters } from '../core/places.ts';
import { ConnectorError, type Connector, type Context, type Metric, type Page, type Product, type Release, type ReleaseState, type Reply, type Review } from '../core/types.ts';

const API = 'https://api.appstoreconnect.apple.com';

/** appVersionState (App Store Connect API) → our words. An unknown value stays 'unknown' and keeps its raw name. */
const STATE: Record<string, ReleaseState> = {
  PREPARE_FOR_SUBMISSION: 'preparing', DEVELOPER_REJECTED: 'preparing', READY_FOR_REVIEW: 'preparing', WAITING_FOR_EXPORT_COMPLIANCE: 'preparing',
  WAITING_FOR_REVIEW: 'submitted', IN_REVIEW: 'in_review', REJECTED: 'rejected', METADATA_REJECTED: 'rejected', INVALID_BINARY: 'rejected',
  ACCEPTED: 'approved', PENDING_DEVELOPER_RELEASE: 'approved', PENDING_APPLE_RELEASE: 'approved', PROCESSING_FOR_DISTRIBUTION: 'approved',
  READY_FOR_DISTRIBUTION: 'live', REPLACED_WITH_NEW_VERSION: 'replaced',
};
/** Phased release: share of users per day (Apple's fixed 7 day plan). */
const PHASE = [1, 2, 5, 10, 20, 50, 100];

/** Sales report: product types that are first downloads and repeat downloads of an app. Updates and purchases are neither. */
const FIRST = new Set(['1', '1F', '1T', 'F1', '1E', '1EP', '1EU']), REPEAT = new Set(['3', '3F', '3T', 'F3']), UPDATE = new Set(['7', '7F', '7T', 'F7']);

const get = async (ctx: Context, path: string, query: Record<string, string>, what: string) => ensure(await ctx.get(API + path, query), what).json();

/** Every page of a list. */
async function every(ctx: Context, path: string, query: Record<string, string>, what: string): Promise<{ data: any[]; included: any[] }> {
  const out: { data: any[]; included: any[] } = { data: [], included: [] };
  for (let url: string | undefined = API + path, q: Record<string, string> | undefined = query; url; q = undefined) {
    const d: any = ensure(await ctx.get(url, q), what).json();
    out.data.push(...(d.data ?? [])); out.included.push(...(d.included ?? [])); url = d.links?.next;
  }
  return out;
}

async function releases(ctx: Context, p: Product): Promise<Release[]> {
  const d = await every(ctx, `/v1/apps/${p.id}/appStoreVersions`, { limit: '50', include: 'appStoreVersionPhasedRelease' }, 'Versions');
  const phase = new Map(d.included.map((x: any) => [x.id, x.attributes]));
  const rows: Release[] = d.data.map((v: any) => {
    const a = v.attributes, ph: any = phase.get(v.relationships?.appStoreVersionPhasedRelease?.data?.id), state = STATE[a.appVersionState] ?? 'unknown';
    const row: Release = { type: 'release', store: 'app-store', productId: p.id, version: a.versionString, platform: String(a.platform ?? '').toLowerCase(), state, raw: a.appVersionState ?? '', createdAt: a.createdDate };
    if (state === 'live') {
      row.rollout = 100;
      if (ph && (ph.phasedReleaseState === 'ACTIVE' || ph.phasedReleaseState === 'PAUSED')) {
        row.rollout = PHASE[Math.min(PHASE.length, Math.max(1, ph.currentDayNumber ?? 1)) - 1];
        row.state = ph.phasedReleaseState === 'PAUSED' ? 'halted' : 'rolling_out';
      }
    }
    return row;
  });
  // Apple keeps old versions as "ready for distribution": per platform only the newest one is really in the store.
  const seen = new Set<string>();
  for (const r of [...rows].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))) {
    if (r.state !== 'live' && r.state !== 'rolling_out' && r.state !== 'halted') continue;
    if (seen.has(r.platform)) { r.state = 'replaced'; delete r.rollout; } else seen.add(r.platform);
  }
  return rows;
}

async function reviews(ctx: Context, p: Product, since: string): Promise<Review[]> {
  const out: Review[] = [];
  let url: string | undefined = `${API}/v1/apps/${p.id}/customerReviews`, query: Record<string, string> | undefined = { limit: '200', sort: '-createdDate', include: 'response' };
  while (url) {
    const d: any = ensure(await ctx.get(url, query), 'Reviews').json(), rep = new Map((d.included ?? []).map((x: any) => [x.id, x.attributes]));
    for (const r of d.data ?? []) {
      const a = r.attributes, x: any = rep.get(r.relationships?.response?.data?.id);
      if (a.createdDate.slice(0, 10) < since) return out;
      out.push({ type: 'review', store: 'app-store', productId: p.id, id: r.id, rating: a.rating, title: a.title ?? undefined, body: a.body ?? '', author: a.reviewerNickname ?? undefined, place: a.territory ? twoLetters(a.territory) : undefined, at: a.createdDate, ...(x ? { reply: { body: x.responseBody, at: x.lastModifiedDate } } : {}) });
    }
    url = d.links?.next; query = undefined;
  }
  return out;
}

/** One day of the Sales and Trends report (tab separated). Rows of other apps and of in-app purchases are skipped.
 * `version.*` say the same downloads once more, by version instead of by country, and the updates to it. */
export function parseSales(tsv: string, appId: string, day: string): Metric[] {
  const [head, ...lines] = tsv.trim().split('\n').map((l) => l.replace(/\r$/, '').split('\t')), col = (n: string) => head.indexOf(n);
  const id = col('Apple Identifier'), kind = col('Product Type Identifier'), units = col('Units'), place = col('Country Code'), version = col('Version');
  if (id < 0 || kind < 0 || units < 0 || place < 0 || version < 0) throw new ConnectorError('schema', 'Sales report: columns changed');
  const sum = new Map<string, number>();
  const add = (name: string, dim: string, x: string, n: number) => { const k = `${name}|${dim}|${x}`; sum.set(k, (sum.get(k) ?? 0) + n); }, ofVersion = (name: string, l: string[], n: number) => { if (l[version]?.trim()) add(name, 'version', l[version].trim(), n); };
  for (const l of lines) {
    if (l[id] !== appId) continue;
    if (UPDATE.has(l[kind]) && Number(l[units]) > 0) ofVersion('version.update', l, Number(l[units]));
    const name = FIRST.has(l[kind]) ? 'installs.first' : REPEAT.has(l[kind]) ? 'installs.repeat' : null, n = Number(l[units]);
    if (!name || !Number.isFinite(n)) continue;
    add(name, 'country', l[place], n); if (name === 'installs.first') ofVersion('version.first', l, n);
  }
  return [...sum].map(([k, value]) => { const [name, dim, x] = k.split('|'); return { type: 'metric', store: 'app-store', productId: appId, day, name, value, dims: { [dim]: x }, complete: true }; });
}

/** What people see in the store. Before the first release: the icon of the newest build. */
async function page(ctx: Context, p: Product): Promise<Page> {
  const live = ensure(await ctx.get('https://itunes.apple.com/lookup', { id: p.id }), 'Store page').json().results?.[0];
  if (live) return { icon: live.artworkUrl512?.replace(/\/512x512bb\.\w+$/, '/256x256bb.png'), ...(live.version && live.currentVersionReleaseDate ? { version: live.version, releasedAt: live.currentVersionReleaseDate } : {}) };
  const d = await get(ctx, '/v1/builds', { 'filter[app]': p.id, sort: '-uploadedDate', limit: '1', 'fields[builds]': 'iconAssetToken' }, 'Icon');
  return { icon: d.data?.[0]?.attributes?.iconAssetToken?.templateUrl?.replace('{w}', '256').replace('{h}', '256').replace('{f}', 'png') };
}

/** One file is about every app of the account, so the second app does not ask for it again. */
const files = new WeakMap<Context, Map<string, Promise<Reply>>>();

async function installs(ctx: Context, p: Product, since: string): Promise<Metric[]> {
  const vendor = ctx.field('vendorNumber');
  if (!vendor) throw new ConnectorError('missing', 'Downloads: the vendor number is not filled in');
  const end = new Date(ctx.now().getTime() - 864e5), from = new Date(Math.max(Date.parse(since), end.getTime() - 364 * 864e5)), days: Date[] = [], out: Metric[][] = [];
  for (let d = from; d <= end; d = new Date(d.getTime() + 864e5)) days.push(d);
  // One file per day: a few at a time, or the first visit takes minutes.
  const one = async (d: Date): Promise<Metric[]> => {
    const day = d.toISOString().slice(0, 10);
    const kept = files.get(ctx) ?? new Map<string, Promise<Reply>>(); files.set(ctx, kept);
    // Kept before the answer is here, so that the same day is never asked for twice. A failed one may be asked for again.
    const ask = kept.get(day) ?? ctx.get(`${API}/v1/salesReports`, { 'filter[frequency]': 'DAILY', 'filter[reportType]': 'SALES', 'filter[reportSubType]': 'SUMMARY', 'filter[vendorNumber]': vendor, 'filter[reportDate]': day }); kept.set(day, ask);
    let r: Reply; try { r = await ask; } catch (e) { kept.delete(day); throw e; }
    if (r.status !== 200 && r.status !== 404) kept.delete(day);
    // 404 means "nothing sold" or "not ready yet". A report is ready within a few days, so an older 404 is a real zero.
    const late = r.status === 404 && end.getTime() - d.getTime() < 3 * 864e5;
    if (late) return [];
    const rows = r.status === 404 ? [] : parseSales(ensure(r, 'Downloads').text(), p.id, day);
    // A day with updates but without a download is a real zero too.
    return rows.some((m) => m.name === 'installs.first') ? rows : [...rows, { type: 'metric', store: 'app-store', productId: p.id, day, name: 'installs.first', value: 0, complete: r.status !== 404 }];
  };
  for (let i = 0; i < days.length; i += 12) out.push(...(await Promise.all(days.slice(i, i + 12).map(one))));
  return out.flat();
}

export const appStore: Connector = {
  id: 'app-store-connect', name: 'App Store Connect', hosts: ['api.appstoreconnect.apple.com'], open: ['itunes.apple.com', ...[1, 2, 3, 4, 5].map((n) => `is${n}-ssl.mzstatic.com`)], page, revision: 2, allReviews: true,
  auth: { type: 'app-store-connect', keyId: 'keyId', issuerId: 'issuerId', privateKey: 'privateKey' },
  fields: [
    { key: 'privateKey', label: 'API key file (.p8)', kind: 'file', secret: true },
    { key: 'keyId', label: 'Key ID', kind: 'text', secret: false },
    { key: 'issuerId', label: 'Issuer ID', kind: 'text', secret: false },
    { key: 'vendorNumber', label: 'Vendor number', kind: 'number', secret: false, optional: true, help: 'Only for downloads. App Store Connect, Payments and Financial Reports, top left.' },
  ],
  steps: ['In App Store Connect open Users and Access, then Integrations.', 'Create a new API key. For downloads it needs a role that can see sales reports.', 'Drop the .p8 file here and paste the two IDs.', 'For downloads, add your vendor number.'],
  capabilities: ['releases', 'reviews', 'installs'], everyMinutes: 60, historyDays: 365,
  async products(ctx) {
    const d = await every(ctx, '/v1/apps', { limit: '200', 'fields[apps]': 'name,bundleId' }, 'Apps');
    return d.data.map((a: any) => ({ store: 'app-store', id: a.id, name: a.attributes.name, platform: 'ios', bundle: a.attributes.bundleId }));
  },
  // Only an Admin key may see the people of the team. Any other answer than yes or no is no answer.
  async strong(ctx) { const r = await ctx.get(`${API}/v1/users`, { limit: '1' }); return r.status === 403 ? false : ensure(r, 'Team').status === 200; },
  async read(ctx, capability, product, since) {
    if (capability === 'releases') return releases(ctx, product);
    if (capability === 'reviews') return reviews(ctx, product, since);
    if (capability === 'installs') return installs(ctx, product, since);
    throw new ConnectorError('missing', `App Store Connect does not have ${capability}`);
  },
};
