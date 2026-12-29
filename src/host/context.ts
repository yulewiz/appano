import { ConnectorError, type Connector, type Context, type Reply } from '../core/types.ts';

/** Signs a request for a connector. Lives in the host: the connector never gets the secret or the token. */
export type Signer = (c: Connector, secrets: Record<string, string>) => Promise<Record<string, string>>;

export interface HostOptions { connector: Connector; values: Record<string, string>; sign: Signer; fetch?: typeof fetch; now?: () => Date; timeoutMs?: number }

/** The only door from a connector to the network: https, GET, listed hosts, no redirects to anywhere else. */
export function context(o: HostOptions): Context {
  const secret = new Set(o.connector.fields.filter((f) => f.secret).map((f) => f.key)), doFetch = o.fetch ?? fetch;
  return {
    now: o.now ?? (() => new Date()),
    field(key) {
      if (secret.has(key)) throw new Error(`${o.connector.id} asked for the secret field ${key}`);
      return o.values[key]?.trim() || undefined;
    },
    async get(url, query): Promise<Reply> {
      const u = new URL(url);
      if (u.protocol !== 'https:' || !o.connector.hosts.includes(u.hostname) || u.username || u.port) throw new Error(`${o.connector.id} may not talk to ${u.host}`);
      for (const [k, v] of Object.entries(query ?? {})) u.searchParams.set(k, v);
      const headers = await o.sign(o.connector, o.values);
      let r: Response, body: Uint8Array;
      try { r = await doFetch(u, { headers, redirect: 'manual', signal: AbortSignal.timeout(o.timeoutMs ?? 30_000) }); body = new Uint8Array(await r.arrayBuffer()); }
      catch { throw new ConnectorError('network', `${o.connector.name}: no connection`); }
      // Sales reports come as a gzip file, not as a content encoding.
      if (body[0] === 0x1f && body[1] === 0x8b) body = new Uint8Array(await new Response(new Blob([body as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
      // Google Play writes its report files in UTF-16.
      const text = new TextDecoder(body[0] === 0xff && body[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(body);
      return { status: r.status, text: () => text, json() { try { return JSON.parse(text); } catch { throw new ConnectorError('schema', `${o.connector.name}: the answer is not JSON`); } } };
    },
  };
}
