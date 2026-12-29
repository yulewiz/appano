import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { CONNECTORS } from '../src/connectors/index.ts';
import { appStore } from '../src/connectors/appStore.ts';
import { googlePlay } from '../src/connectors/googlePlay.ts';
import { context } from '../src/host/context.ts';
import { signer } from '../src/host/sign.ts';
import { fake } from './helpers.ts';

test('a connector can only reach its own hosts over https, and never a secret', async () => {
  const { ctx, calls } = fake(appStore, { privateKey: 'SECRET', keyId: 'K' }, {});
  for (const u of ['https://evil.example/v1', 'http://api.appstoreconnect.apple.com/v1', 'https://api.appstoreconnect.apple.com:8443/', 'https://a@api.appstoreconnect.apple.com/']) await assert.rejects(ctx.get(u), /may not talk/);
  assert.equal(calls.length, 0); assert.throws(() => ctx.field('privateKey'), /secret field/); assert.equal(ctx.field('keyId'), 'K');
});

test('connector files use web standards only and import nothing but the core', () => {
  for (const f of readdirSync(new URL('../src/connectors', import.meta.url))) {
    const s = readFileSync(new URL(`../src/connectors/${f}`, import.meta.url), 'utf8');
    for (const m of s.matchAll(/from '([^']+)'/g)) assert.match(m[1], f === 'index.ts' ? /^\.\.?\// : /^\.\.\/core\//, `${f}: ${m[1]}`);
    assert.doesNotMatch(s, /\b(process|Buffer|require|document|window|fetch)\b[.(]/, f);
  }
});

test('every connector is complete: unique id, secret file, hosts, steps', () => {
  assert.equal(new Set(CONNECTORS.map((c) => c.id)).size, CONNECTORS.length);
  for (const c of CONNECTORS) { assert.ok(c.hosts.length && c.steps.length && c.capabilities.length, c.id); if (c.auth.type !== 'none') assert.ok(c.fields.some((f) => f.secret), c.id); for (const k of Object.entries(c.auth)) if (k[0] !== 'type' && typeof k[1] === 'string') assert.ok(c.fields.some((f) => f.key === k[1]), `${c.id}: ${k[1]}`); }
});

const parts = (h: Record<string, string>) => { const [a, b, s] = h.Authorization.slice(7).split('.'); return { head: JSON.parse(Buffer.from(a, 'base64url').toString()), claims: JSON.parse(Buffer.from(b, 'base64url').toString()), data: Buffer.from(`${a}.${b}`), sig: Buffer.from(s, 'base64url') }; };
test('Apple: a valid short lived token, kept until it nears its end', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), key = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  let t = Date.parse('2026-12-25T09:00:00Z'); const s = signer(fetch, () => t), v = { keyId: 'K1', issuerId: 'I1', privateKey: key }, a = await s(appStore, v), p = parts(a);
  assert.deepEqual([p.head.kid, p.head.alg, p.claims.iss, p.claims.aud], ['K1', 'ES256', 'I1', 'appstoreconnect-v1']); assert.ok(p.claims.exp - p.claims.iat <= 1200);
  assert.ok(verify('sha256', p.data, { key: publicKey, dsaEncoding: 'ieee-p1363' }, p.sig));
  assert.equal((await s(appStore, v)).Authorization, a.Authorization); t += 16 * 60e3; assert.notEqual((await s(appStore, v)).Authorization, a.Authorization);
  await assert.rejects(signer()(appStore, { ...v, privateKey: 'nonsense' }), /not a private key/);
});

test('Google: the token is asked only from Google, whatever the file says; errors never carry the key', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 }), key = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, asked: string[] = [];
  const json = JSON.stringify({ client_email: 'a@b', private_key: key, token_uri: 'https://evil.example/token' });
  const ok = (async (u: string) => { asked.push(u); return new Response('{"access_token":"T"}'); }) as unknown as typeof fetch, no = (async () => new Response('{"error":"x"}', { status: 400 })) as unknown as typeof fetch;
  assert.equal((await signer(ok)(googlePlay, { serviceAccount: json })).Authorization, 'Bearer T'); assert.deepEqual(asked, ['https://oauth2.googleapis.com/token']);
  await assert.rejects(signer(no)(googlePlay, { serviceAccount: json }), (e: Error) => /did not accept/.test(e.message) && !e.message.includes('PRIVATE'));
});

test('a public host is asked without the key, a picture becomes something a page can show', async () => {
  const sent: [string, unknown][] = [], png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const f = (async (u: URL, o: RequestInit) => { sent.push([u.hostname, (o.headers as any).Authorization]); return u.hostname === 'itunes.apple.com' ? Response.json({ results: [{ artworkUrl512: 'https://is1-ssl.mzstatic.com/a/icon.png/512x512bb.jpg' }] }) : new Response(png, { headers: { 'content-type': 'image/png' } }); }) as unknown as typeof fetch;
  const ctx = context({ connector: appStore, values: {}, sign: async () => ({ Authorization: 'Bearer secret' }), fetch: f }), { icon: url } = await appStore.page!(ctx, { store: 'app-store', id: '1', name: 'n', platform: 'ios' });
  assert.equal(url, 'https://is1-ssl.mzstatic.com/a/icon.png/256x256bb.png'); assert.equal((await ctx.get(url!)).text(), 'data:image/png;base64,iVBORw==');
  await ctx.get('https://api.appstoreconnect.apple.com/v1/apps');
  assert.deepEqual(sent, [['itunes.apple.com', undefined], ['is1-ssl.mzstatic.com', undefined], ['api.appstoreconnect.apple.com', 'Bearer secret']]);
});
test('icon and release day come from the Play store page', async () => {
  const { ctx } = fake(googlePlay, { packageName: 'a.b' }, { '/store/apps/details': '<meta property="og:image" content="https://play-lh.googleusercontent.com/Ab-1_c=s0-br30"><div class="a">Updated on</div><div class="b">Dec 27, 2026</div>' });
  assert.deepEqual(await googlePlay.page!(ctx, { store: 'google-play', id: 'a.b', name: 'n', platform: 'android' }), { icon: 'https://play-lh.googleusercontent.com/Ab-1_c=s256', releasedAt: '2026-12-27' });
});
