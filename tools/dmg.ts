// Tauri carries its own script for the window of a disk image inside its program and only unpacks it while it builds one itself.
//   node tools/dmg.ts <folder>     writes bundle_dmg.sh and what it needs into that folder
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const to = process.argv[2]!, all = readFileSync(createRequire(import.meta.url).resolve(`@tauri-apps/cli-darwin-${process.arch}`)), text = all.toString('latin1');
const cut = (from: number, end: string): string => { const e = text.indexOf(end, from); if (from < 0 || e < 0) throw new Error('This Tauri keeps the script somewhere else'); return text.slice(from, e + end.length); };
const at = text.indexOf('Create a read-only disk image'), layout = text.indexOf('on run (volumeName)', at);
mkdirSync(join(to, 'support'), { recursive: true });
writeFileSync(join(to, 'bundle_dmg.sh'), Buffer.from(cut(text.lastIndexOf('#!/', at), '\nexit 0\n'), 'latin1'), { mode: 0o755 });
writeFileSync(join(to, 'support/template.applescript'), Buffer.from(cut(layout, '\nend run\n'), 'latin1'));
writeFileSync(join(to, '.this-is-the-create-dmg-repo'), ''); // The script looks for its helpers next to itself only with this file.
