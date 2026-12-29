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
/** One script out of a module and everything it needs, for an engine without modules (src-tauri/src/alone.rs). */
export function bundle(entry: string): string {
  const parts: string[] = [], done = new Map<string, { at: number; names: string[] } | null>();
  const add = (f: string): { at: number; names: string[] } => {
    const old = done.get(f); if (old) return old;
    if (old === null) throw new Error(`${f} needs itself`);
    done.set(f, null);
    const names: string[] = [];
    const js = plain(readFileSync(join(ROOT, 'src', f), 'utf8'))
      .replace(/^import \{([^}]*)\} from '([^']+)\.js';/gm, (_, what: string, from: string) => {
        const { at, names: has } = add(join(dirname(f), `${from}.ts`)), want = what.split(',').map((x) => x.trim()).filter(Boolean);
        for (const w of want) if (!has.includes(w.split(' ')[0]!)) throw new Error(`${f} wants ${w} from ${from}`);
        return `const { ${want.map((w) => w.replace(' as ', ': ')).join(', ')} } = m[${at}];`;
      })
      .replace(/^export (async function|function|const|class) (\w+)/gm, (_, kind: string, name: string) => { names.push(name); return `${kind} ${name}`; });
    if (/^(import|export)\b/m.test(js)) throw new Error(`${f}: this way to import or export is not known here`);
    const me = { at: parts.length, names };
    parts.push(`m[${me.at}] = (() => {\n${js.replace(/^\s*\n/gm, '')}\nreturn { ${names.join(', ')} };\n})();`);
    done.set(f, me);
    return me;
  };
  const { at, names } = add(entry);
  return `'use strict';\nconst m = [];\n${parts.join('\n')}\nObject.assign(globalThis, { ${names.map((n) => `${n}: m[${at}].${n}`).join(', ')} });\n`;
}
export const list = (): string => `${JSON.stringify(CONNECTORS.map(({ id, name, hosts, open = [], auth, fields }) => ({ id, name, hosts, open, auth, secrets: fields.filter((f) => f.secret).map((f) => f.key) })), null, 2)}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  rmSync(OUT, { recursive: true, force: true });
  for (const f of FILES) { const to = join(OUT, f.replace(/\.ts$/, '.js')); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, plain(readFileSync(join(ROOT, 'src', f), 'utf8'))); }
  writeFileSync(join(OUT, 'index.html'), readFileSync(join(ROOT, 'src/window/index.html'), 'utf8').replace('%TOKEN%', ''));
  copyFileSync(join(ROOT, 'src/window/app.css'), join(OUT, 'app.css'));
  for (const x of ['latin', 'latin-ext']) copyFileSync(join(ROOT, `node_modules/@fontsource-variable/overpass/files/overpass-${x}-wght-normal.woff2`), join(OUT, `font-${x}.woff2`));
  writeFileSync(join(ROOT, 'src-tauri/connectors.json'), list());
  writeFileSync(join(ROOT, 'src-tauri/alone.js'), bundle('desk/alone.ts'));
  console.log(`dist: ${FILES.length} files`);
}
