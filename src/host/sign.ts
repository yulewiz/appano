import { ConnectorError, type Connector } from '../core/types.ts';
import { pause, type Signer } from './context.ts';

const b64 = (x: string | ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...(typeof x === 'string' ? new TextEncoder().encode(x) : new Uint8Array(x)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pem = (t: string) => { const m = /-----BEGIN PRIVATE KEY-----([\s\S]+?)-----END PRIVATE KEY-----/.exec(t); if (!m) throw new ConnectorError('auth', 'This is not a private key file'); return Uint8Array.from(atob(m[1].replace(/\s/g, '')), (c) => c.charCodeAt(0)); };

async function jwt(head: object, claims: object, key: string, alg: 'ES256' | 'RS256'): Promise<string> {
  const algo = alg === 'ES256' ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  let k: CryptoKey;
  try { k = await crypto.subtle.importKey('pkcs8', pem(key), algo, false, ['sign']); } catch (e) { throw e instanceof ConnectorError ? e : new ConnectorError('auth', 'The private key could not be read'); }
  const t = `${b64(JSON.stringify({ alg, typ: 'JWT', ...head }))}.${b64(JSON.stringify(claims))}`;
  return `${t}.${b64(await crypto.subtle.sign(alg === 'ES256' ? { name: 'ECDSA', hash: 'SHA-256' } : algo, k, new TextEncoder().encode(t)))}`;
}

/** One signer per connection: it keeps the short lived token in memory and renews it before it ends. */
export function signer(doFetch: typeof fetch = fetch, now: () => number = Date.now): Signer {
  let kept: { token: string; until: number } | null = null;
  return async (c: Connector, v): Promise<Record<string, string>> => {
    const a = c.auth;
    if (a.type === 'none') return {};
    if (a.type === 'bearer') return { Authorization: `Bearer ${v[a.token]}` };
    if (!kept || kept.until < now()) {
      const s = Math.floor(now() / 1000);
      if (a.type === 'app-store-connect') kept = { token: await jwt({ kid: v[a.keyId] }, { iss: v[a.issuerId], iat: s, exp: s + 1140, aud: 'appstoreconnect-v1' }, v[a.privateKey] ?? '', 'ES256'), until: now() + 15 * 60e3 };
      else {
        let j: any; try { j = JSON.parse(v[a.json] ?? ''); } catch { throw new ConnectorError('auth', 'This is not a service account file'); }
        // The address inside the file is not trusted: a doctored file could send the signed token elsewhere.
        const aud = 'https://oauth2.googleapis.com/token', assertion = await jwt({ kid: j.private_key_id }, { iss: j.client_email, scope: a.scopes.join(' '), aud, iat: s, exp: s + 3600 }, j.private_key ?? '', 'RS256');
        const r = await doFetch(aud, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) }), d: any = await r.json().catch(() => ({}));
        if (r.status === 429 || r.status >= 500) throw new ConnectorError(r.status === 429 ? 'quota' : 'network', 'Google did not answer', pause(r.headers.get('retry-after')));
        if (!d.access_token) throw new ConnectorError('auth', 'Google did not accept this service account');
        kept = { token: d.access_token, until: now() + 45 * 60e3 };
      }
    }
    return { Authorization: `Bearer ${kept.token}` };
  };
}
