// Reads real data with your own keys and prints a short summary. Nothing is stored.
//   node tools/try.ts app-store-connect keyId=… issuerId=… privateKey=@/path/key.p8 [vendorNumber=…]
//   node tools/try.ts google-play serviceAccount=@/path/account.json packageName=com.example.app
// A value that starts with @ is read from that file.
import { readFileSync } from 'node:fs';
import { CONNECTORS } from '../src/connectors/index.ts';
import { check } from '../src/core/check.ts';
import { context } from '../src/host/context.ts';
import { signer } from '../src/host/sign.ts';

const [id, ...rest] = process.argv.slice(2), connector = CONNECTORS.find((c) => c.id === id);
if (!connector) { console.error(`Connectors: ${CONNECTORS.map((c) => c.id).join(', ')}`); process.exit(2); }
const values = Object.fromEntries(rest.map((x) => { const i = x.indexOf('='), v = x.slice(i + 1); return [x.slice(0, i), v.startsWith('@') ? readFileSync(v.slice(1).replace(/^~/, process.env.HOME ?? ''), 'utf8') : v]; }));
const ctx = context({ connector, values, sign: signer() });
for (const p of await connector.products(ctx)) {
  console.log(`\n${p.name} (${p.store}, ${p.id})`);
  for (const c of await check(connector, ctx, p)) console.log(` ${c.ok ? 'ok ' : 'NO '} ${c.capability}${c.message ? ` · ${c.message}` : ''}`);
  for (const r of (await connector.read(ctx, 'releases', p, '2000-01-01')).slice(0, 4)) if (r.type === 'release') console.log(`   ${r.version.padEnd(8)} ${r.state}${r.rollout !== undefined ? ` ${r.rollout}%` : ''}`);
  const rv = await connector.read(ctx, 'reviews', p, '2000-01-01'); console.log(`   reviews: ${rv.length}, without a reply: ${rv.filter((r) => r.type === 'review' && !r.reply).length}`);
}
