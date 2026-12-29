// Writes what the desktop app carries: dist/ (the window, plain JavaScript) and src-tauri/connectors.json (which hosts and
// which keys belong to a connector, for the native door).  npm run build
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONNECTORS } from '../src/connectors/index.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url)), OUT = join(ROOT, 'dist');
/** Only what a web page can run: no Node file gets in. */
export const FILES = ['core', 'connectors', 'window'].flatMap((d) => readdirSync(join(ROOT, 'src', d)).filter((f) => f.endsWith('.ts')).map((f) => `${d}/${f}`)).concat('host/context.ts', 'desk/api.ts', 'desk/shell.ts');
export const plain = (ts: string): string => stripTypeScriptTypes(ts).replace(/((?:from|import)\s*\(?\s*')(\.[^']+)\.ts'/g, "$1$2.js'");
export const list = (): string => `${JSON.stringify(CONNECTORS.map(({ id, name, hosts, open = [], auth, fields }) => ({ id, name, hosts, open, auth, secrets: fields.filter((f) => f.secret).map((f) => f.key) })), null, 2)}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  rmSync(OUT, { recursive: true, force: true });
  for (const f of FILES) { const to = join(OUT, f.replace(/\.ts$/, '.js')); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, plain(readFileSync(join(ROOT, 'src', f), 'utf8'))); }
  writeFileSync(join(OUT, 'index.html'), readFileSync(join(ROOT, 'src/window/index.html'), 'utf8').replace('%TOKEN%', ''));
  copyFileSync(join(ROOT, 'src/window/app.css'), join(OUT, 'app.css'));
  for (const x of ['latin', 'latin-ext']) copyFileSync(join(ROOT, `node_modules/@fontsource-variable/overpass/files/overpass-${x}-wght-normal.woff2`), join(OUT, `font-${x}.woff2`));
  writeFileSync(join(ROOT, 'src-tauri/connectors.json'), list());
  console.log(`dist: ${FILES.length} files`);
}
