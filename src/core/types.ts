// The contract between Appano and a connector. A connector is one file: it says what it needs, what it brings, and how
// to read it. It never sees a secret: it asks the host for a path, the host signs the request (src/host) and only talks
// to the hosts listed here. Connectors use web standards only (no Node, no DOM), so the same file runs in the desktop
// app and, later, on a server.

export type Capability = 'releases' | 'reviews' | 'installs' | 'revenue' | 'usage' | 'crashes' | 'posts' | 'site';

/** What the user types in. `secret` fields go to the system keychain, never to the database or a log. */
export interface Field { key: string; label: string; kind: 'text' | 'number' | 'file'; secret: boolean; optional?: boolean; help?: string }

/** How the host signs requests. Fields are referred to by key. */
export type Auth =
  | { type: 'app-store-connect'; keyId: string; issuerId: string; privateKey: string }
  | { type: 'google-service-account'; json: string; scopes: string[] }
  | { type: 'bearer'; token: string }
  | { type: 'none' };

export type ReleaseState = 'preparing' | 'submitted' | 'in_review' | 'rejected' | 'approved' | 'rolling_out' | 'live' | 'halted' | 'replaced' | 'unknown';

/** `bundle`: bundle identifier or package name. The same one in two stores is the same app. */
export interface Product { store: string; id: string; name: string; platform: string; bundle?: string }
export interface Release { type: 'release'; store: string; productId: string; version: string; platform: string; state: ReleaseState; raw: string; createdAt?: string; rollout?: number }
export interface Review { type: 'review'; store: string; productId: string; id: string; rating: number; title?: string; body: string; author?: string; place?: string; version?: string; at: string; reply?: { body: string; at?: string } }
/** One number for one day. `complete: false` means the store may still change it. */
export interface Metric { type: 'metric'; store: string; productId: string; day: string; name: string; value: number; dims?: Record<string, string>; complete: boolean }
export type Row = Release | Review | Metric;

/** `missing`: an optional field is not filled in, which is no failure. `absent`: the store does not know what was filled in. */
export type Trouble = 'auth' | 'permission' | 'quota' | 'network' | 'missing' | 'absent' | 'schema';
export class ConnectorError extends Error {
  trouble: Trouble; retryAfter?: number;
  constructor(trouble: Trouble, message: string, retryAfter?: number) { super(message); this.name = 'ConnectorError'; this.trouble = trouble; this.retryAfter = retryAfter; }
}

/** `version` is left out when the page does not say it. `releasedAt` is a day or a full time. */
export interface Page { icon?: string; version?: string; releasedAt?: string }
/** The text of a picture is a data: address, ready to be shown. */
/** `after`: how many seconds the store wants to be left alone. */
export interface Reply { status: number; after?: number; json(): any; text(): string }
export interface Context {
  /** GET only: a connector cannot change anything in the user's account. */
  get(url: string, query?: Record<string, string>): Promise<Reply>;
  /** A field that is not secret (secret ones throw). */
  field(key: string): string | undefined;
  now(): Date;
}

export interface Check { capability: Capability; ok: boolean; trouble?: Trouble; message?: string }

export interface Connector {
  id: string; name: string; hosts: string[]; auth: Auth; fields: Field[];
  /** Public hosts, for example the store page. They are asked without the key: the host never sends it there. */
  open?: string[];
  /** Steps shown in the connect window, in order. */
  steps: string[];
  capabilities: Capability[];
  /** `read` brings every review the store has, not only the newest ones. */
  allReviews?: boolean;
  /** How often it makes sense to ask, and how far back the source goes. */
  everyMinutes: number; historyDays: number | null;
  /** How many days back a store still corrects its reports, 3 when it is not said. */
  correctsDays?: number;
  products(ctx: Context): Promise<Product[]>;
  read(ctx: Context, capability: Capability, product: Product, since: string): Promise<Row[]>;
  /** What the public store page says: address of the icon (about 256 pixels) and when the version people get now came out. */
  page?(ctx: Context, product: Product): Promise<Page>;
  /** Can this key do far more than Appano needs? Asked before it goes to a phone. */
  strong?(ctx: Context): Promise<boolean>;
  /** Raised when `read` learns to bring more. The next read then goes back to the first day once. */
  revision?: number;
}
