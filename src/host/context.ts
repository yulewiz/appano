import { ConnectorError, type Connector, type Context, type Reply } from '../core/types.ts';

/** Signs a request for a connector. Lives in the host: the connector never gets the secret or the token. */
export type Signer = (c: Connector, secrets: Record<string, string>) => Promise<Record<string, string>>;

export interface HostOptions { connector: Connector; values: Record<string, string>; sign: Signer; fetch?: typeof fetch; now?: () => Date; timeoutMs?: number }

/** What `field` may give: everything but the secrets. */
export const fields = (c: Connector, values: Record<string, string>) => (key: string): string | undefined => {
  if (c.fields.some((f) => f.secret && f.key === key)) throw new Error(`${c.id} asked for the secret field ${key}`);
  return values[key]?.trim() || undefined;
};
/** Retry-After is a number of seconds or a date. A day is the most we wait. */
export const pause = (x: string | null | undefined, now = Date.now()): number | undefined => { const s = !x ? NaN : /^\d+$/.test(x.trim()) ? Number(x) : (Date.parse(x) - now) / 1000; return s > 0 ? Math.min(86_400, Math.ceil(s)) : undefined; };
export const reply = (name: string, status: number, text: string, after?: string | null): Reply => ({ status, after: pause(after), text: () => text, json() { try { return JSON.parse(text); } catch { throw new ConnectorError('schema', `${name}: the answer is not JSON`); } } });

/** The only door from a connector to the network: https, GET, listed hosts, no redirects to anywhere else. */
export function context(o: HostOptions): Context {
  const doFetch = o.fetch ?? fetch;
  return {
    now: o.now ?? (() => new Date()),
    field: fields(o.connector, o.values),
    async get(url, query): Promise<Reply> {
      const u = new URL(url);
      const own = o.connector.hosts.includes(u.hostname);
      if (u.protocol !== 'https:' || !(own || o.connector.open?.includes(u.hostname)) || u.username || u.port) throw new Error(`${o.connector.id} may not talk to ${u.host}`);
      for (const [k, v] of Object.entries(query ?? {})) u.searchParams.set(k, v);
      const headers = own ? await o.sign(o.connector, o.values) : {};
      let r: Response, body: Uint8Array;
      try { r = await doFetch(u, { headers, redirect: 'manual', signal: AbortSignal.timeout(o.timeoutMs ?? 30_000) }); body = new Uint8Array(await r.arrayBuffer()); }
      catch { throw new ConnectorError('network', `${o.connector.name}: no connection`); }
      const picture = /^image\/(png|jpeg|webp)\b/.exec(r.headers.get('content-type') ?? '')?.[0];
      if (picture) return reply(o.connector.name, r.status, body.length > 2e6 ? '' : `data:${picture};base64,${btoa(Array.from(body, (x) => String.fromCharCode(x)).join(''))}`);
      // Sales reports come as a gzip file, not as a content encoding.
      if (body[0] === 0x1f && body[1] === 0x8b) body = new Uint8Array(await new Response(new Blob([body as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
      // Google Play writes its report files in UTF-16.
      const text = new TextDecoder(body[0] === 0xff && body[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(body);
      return reply(o.connector.name, r.status, text, r.headers.get('retry-after'));
    },
  };
}
