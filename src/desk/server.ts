// Opens Appano in the browser instead of its own window, for working on it:  npm start
// Only this computer can reach it, and only a page that got the one-time token from us may ask for anything.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { Db } from '../core/db.ts';
import { ConnectorError } from '../core/types.ts';
import { api } from './api.ts';
import { dataFile, keychain, nodeDesk, openDb, type Vault } from './node.ts';

const SRC = fileURLToPath(new URL('../', import.meta.url)), FONT = fileURLToPath(new URL('../../node_modules/@fontsource-variable/overpass/files/', import.meta.url));
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const read = async (q: IncomingMessage): Promise<any> => { let n = 0; const parts: Buffer[] = []; for await (const b of q) { n += b.length; if (n > 1e6) throw new Error('Too large'); parts.push(b); } return JSON.parse(Buffer.concat(parts).toString() || '{}'); };

export function serve(db: Db, vault: Vault, token = randomBytes(24).toString('hex')): Server {
  const ask = api(nodeDesk(db, vault));
  const s = createServer(async (q, a) => {
    const send = (code: number, body: string | Buffer, type: string) => { a.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' }); a.end(body); }, json = (code: number, x: unknown) => send(code, JSON.stringify(x), 'application/json');
    try {
      const { port } = s.address() as { port: number }, path = new URL(q.url ?? '/', 'http://x').pathname;
      if (q.headers.host !== `127.0.0.1:${port}`) return json(403, { error: 'Not here' });
      if (path.startsWith('/api/')) {
        if (q.headers['x-appano'] !== token) return json(403, { error: 'Not allowed' });
        if (path !== '/api/board' && q.method !== 'POST') return json(405, { error: 'POST only' });
        return json(200, await ask(path, q.method === 'POST' ? await read(q) : undefined));
      }
      if (path === '/') return send(200, readFileSync(`${SRC}window/index.html`, 'utf8').replace('%TOKEN%', token), 'text/html; charset=utf-8');
      if (path === '/app.css') return send(200, readFileSync(`${SRC}window/app.css`), 'text/css');
      const font = /^\/font-(latin|latin-ext)\.woff2$/.exec(path);
      if (font) return send(200, readFileSync(`${FONT}overpass-${font[1]}-wght-normal.woff2`), 'font/woff2');
      const m = /^\/((?:window|core)\/[a-zA-Z]+)\.(?:js|ts)$/.exec(path);
      if (m && existsSync(`${SRC}${m[1]}.ts`)) return send(200, stripTypeScriptTypes(readFileSync(`${SRC}${m[1]}.ts`, 'utf8')), 'text/javascript');
      return send(404, '', 'text/plain');
    } catch (e) { return json(e instanceof ConnectorError ? 422 : 500, e instanceof ConnectorError ? { error: e.message, trouble: e.trouble } : { error: 'Something went wrong' }); }
  });
  return s;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = serve(await openDb(dataFile()), keychain);
  s.listen(Number(process.env.PORT ?? 4517), '127.0.0.1', () => console.log(`Appano: http://127.0.0.1:${(s.address() as { port: number }).port}`));
}
