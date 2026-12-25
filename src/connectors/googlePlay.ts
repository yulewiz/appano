import { ensure } from '../core/errors.ts';
import { ConnectorError, type Connector, type Context, type Product, type Release, type ReleaseState, type Review } from '../core/types.ts';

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

export const googlePlay: Connector = {
  id: 'google-play', name: 'Google Play', hosts: ['androidpublisher.googleapis.com'],
  auth: { type: 'google-service-account', json: 'serviceAccount', scopes: ['https://www.googleapis.com/auth/androidpublisher'] },
  fields: [
    { key: 'serviceAccount', label: 'Service account file (JSON)', kind: 'file', secret: true },
    { key: 'packageName', label: 'Package name', kind: 'text', secret: false, help: 'For example com.example.notes' },
    { key: 'track', label: 'Track', kind: 'text', secret: false, optional: true, help: 'Empty means production.' },
  ],
  steps: ['In Google Cloud create a service account and download its JSON key.', 'In Play Console invite that account under Users and permissions.', 'Drop the JSON file here and type your package name.'],
  capabilities: ['releases', 'reviews'], everyMinutes: 60, historyDays: 7,
  async products(ctx) {
    const id = ctx.field('packageName');
    if (!id) throw new ConnectorError('missing', 'The package name is not filled in');
    return [{ store: 'google-play', id, name: id, platform: 'android' }];
  },
  async read(ctx, capability, product, since) {
    if (capability === 'releases') return releases(ctx, product);
    if (capability === 'reviews') return reviews(ctx, product, since);
    throw new ConnectorError('missing', `Google Play does not have ${capability}`);
  },
};
