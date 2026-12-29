import { ensure } from '../core/errors.ts';
import { ConnectorError, type Connector, type Context, type Metric, type Page, type Product, type Release, type ReleaseState, type Review } from '../core/types.ts';

const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';

/** releaseLifecycleState (Android Publisher API, ReleaseSummary) → our words. PUBLISHED also covers a partial or halted
 * rollout: Play does not say the share of users here, so we do not show one. */
const STATE: Record<string, ReleaseState> = {
  DRAFT: 'preparing', NOT_SENT_FOR_REVIEW: 'preparing', QUEUED: 'submitted', IN_REVIEW: 'in_review', APPROVED_NOT_PUBLISHED: 'approved', NOT_APPROVED: 'rejected', PUBLISHED: 'live',
};

/** "3 (2.4.0)" is Play's default release name: version code, then version name. A name the user typed stays as it is. */
export const versionOf = (name: string): string => /^\d+ \((.+)\)$/.exec(name.trim())?.[1] ?? name.trim();

async function releases(ctx: Context, p: Product): Promise<Release[]> {
  const track = ctx.field('track') || 'production', d = ensure(await ctx.get(`${API}/${encodeURIComponent(p.id)}/tracks/${encodeURIComponent(track)}/releases`), 'Versions').json();
  return (d.releases ?? []).map((r: any) => {
    const raw = String(r.releaseLifecycleState ?? '').replace(/^RELEASE_LIFECYCLE_STATE_/, ''), state = STATE[raw] ?? 'unknown';
    return { type: 'release', store: 'google-play', productId: p.id, version: versionOf(r.releaseName ?? ''), platform: 'android', state, raw };
  });
}

/** Play only gives reviews written or changed in the last week, and only those with text. */
async function reviews(ctx: Context, p: Product, since: string): Promise<Review[]> {
  const out: Review[] = [];
  let token: string | undefined;
  do {
    const d: any = ensure(await ctx.get(`${API}/${encodeURIComponent(p.id)}/reviews`, { maxResults: '100', ...(token ? { token } : {}) }), 'Reviews').json();
    for (const r of d.reviews ?? []) {
      const u = r.comments?.find((c: any) => c.userComment)?.userComment, a = r.comments?.find((c: any) => c.developerComment)?.developerComment, iso = (t: any) => new Date(Number(t?.seconds ?? 0) * 1000).toISOString();
      if (!u) continue;
      const at = iso(u.lastModified); if (at.slice(0, 10) < since) continue;
      // Old reviews carry the title before a tab.
      const [x, y] = String(u.text ?? '').split('\t', 2), title = y !== undefined ? x.trim() : '', body = (y ?? x).trim();
      out.push({ type: 'review', store: 'google-play', productId: p.id, id: r.reviewId, rating: u.starRating, ...(title ? { title } : {}), body, author: r.authorName || undefined, place: u.reviewerLanguage, version: u.appVersionName || undefined, at, ...(a ? { reply: { body: a.text, at: iso(a.lastModified) } } : {}) });
    }
    token = d.tokenPagination?.nextPageToken;
  } while (token);
  return out;
}

/** A line of a CSV file, with "quoted, parts". */
const cells = (l: string): string[] => [...l.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]));

/** The monthly installs report by country. `installs.users` is Play's "Daily User Installs": it is not measured the way
 * Apple counts first downloads, so it keeps its own name. */
export function parseInstalls(csv: string, id: string, since: string): Metric[] {
  const [head, ...lines] = csv.trim().split(/\r?\n/).map(cells), col = (n: string) => head.indexOf(n), day = col('Date'), place = col('Country'), n = col('Daily User Installs');
  if (day < 0 || place < 0 || n < 0) throw new ConnectorError('schema', 'Installs report: columns changed');
  return lines.filter((l) => l[day] >= since).map((l) => row(id, l[day], Number(l[n]) || 0, { country: l[place] || '?' }));
}
const row = (productId: string, day: string, value: number, dims?: Record<string, string>): Metric => ({ type: 'metric', store: 'google-play', productId, day, name: 'installs.users', value, ...(dims ? { dims } : {}), complete: true });
/** A day without a line, after the first one and before the last one, is a real zero. Only in months whose file is there. */
export function zeros(rows: Metric[], id: string, since: string, months: Set<string>): Metric[] {
  const there = new Set(rows.map((m) => m.day)), all = [...there].sort(), out: Metric[] = [];
  for (let d = Date.parse(all[0]); d < Date.parse(all.at(-1)!); d += 864e5) { const x = new Date(d).toISOString().slice(0, 10); if (x >= since && !there.has(x) && months.has(x.slice(0, 7))) out.push(row(id, x, 0)); }
  return [...rows.filter((m) => m.day >= since), ...out];
}

/** Files for each month from `since` until today. Play posts them 3 to 7 days late, so the newest month may not be there yet. */
async function installs(ctx: Context, p: Product, since: string): Promise<Metric[]> {
  const bucket = /^(?:gs:\/\/)?([a-z0-9._-]+)/i.exec(ctx.field('reports') ?? '')?.[1];
  if (!bucket) throw new ConnectorError('missing', 'Downloads: the report address is not filled in');
  const out: Metric[] = [], months = new Set<string>(), end = ctx.now().toISOString().slice(0, 7);
  for (let m = since.slice(0, 7); m <= end; m = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 1)).toISOString().slice(0, 7)) {
    const r = await ctx.get(`https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(`stats/installs/installs_${p.id}_${m.replace('-', '')}_country.csv`)}`, { alt: 'media' });
    if (r.status === 404) continue;
    out.push(...parseInstalls(ensure(r, 'Downloads').text(), p.id, '')); months.add(m);
  }
  return zeros(out, p.id, since, months);
}

/** Play has no address for it that only reads, so it comes from the public store page. */
async function page(ctx: Context, p: Product): Promise<Page> {
  // The page is about the version everyone gets, not about the one testers get.
  const everyone = (ctx.field('track') || 'production') === 'production', html = ensure(await ctx.get('https://play.google.com/store/apps/details', { id: p.id, hl: 'en' }), 'Store page').text();
  const day = Date.parse(`${/Updated on<\/div><div[^>]*>([^<]+)</.exec(html)?.[1]} UTC`);
  return { icon: /<meta property="og:image" content="(https:\/\/play-lh\.googleusercontent\.com\/[\w-]+)/.exec(html)?.[1].concat('=s256'), ...(Number.isNaN(day) || !everyone ? {} : { releasedAt: new Date(day).toISOString().slice(0, 10) }) };
}

export const googlePlay: Connector = {
  id: 'google-play', name: 'Google Play', hosts: ['androidpublisher.googleapis.com', 'storage.googleapis.com'], open: ['play.google.com', 'play-lh.googleusercontent.com'], page,
  auth: { type: 'google-service-account', json: 'serviceAccount', scopes: ['https://www.googleapis.com/auth/androidpublisher', 'https://www.googleapis.com/auth/devstorage.read_only'] },
  fields: [
    { key: 'serviceAccount', label: 'Service account file (JSON)', kind: 'file', secret: true },
    { key: 'packageName', label: 'Package name', kind: 'text', secret: false, help: 'For example com.example.notes' },
    { key: 'track', label: 'Track', kind: 'text', secret: false, optional: true, help: 'Empty means production.' },
    { key: 'reports', label: 'Report address', kind: 'text', secret: false, optional: true, help: 'Only for downloads. Play Console, Play apps reports, Statistics, Copy Cloud Storage URI.' },
  ],
  steps: ['In Google Cloud create a service account and download its JSON key.', 'In Play Console invite that account under Users and permissions.', 'Drop the JSON file here and type your package name.', 'For downloads, give the account "View app information" for all apps and paste the report address.'],
  capabilities: ['releases', 'reviews', 'installs'], everyMinutes: 60, historyDays: 365, correctsDays: 35, revision: 1,
  async products(ctx) {
    const id = ctx.field('packageName');
    if (!id) throw new ConnectorError('missing', 'The package name is not filled in');
    return [{ store: 'google-play', id, name: id, platform: 'android', bundle: id }];
  },
  async read(ctx, capability, product, since) {
    if (capability === 'releases') return releases(ctx, product);
    if (capability === 'reviews') return reviews(ctx, product, since);
    if (capability === 'installs') return installs(ctx, product, since);
    throw new ConnectorError('missing', `Google Play does not have ${capability}`);
  },
};
