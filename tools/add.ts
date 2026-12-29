// Adds a connection from the command line. A secret given as @/path stays in its own file, Appano only remembers where it is.
//   node tools/add.ts google-play serviceAccount=@/path/account.json packageName=com.example.app
import { CONNECTORS } from '../src/connectors/index.ts';
import { addSource } from '../src/core/db.ts';
import { dataFile, openDb } from '../src/desk/node.ts';

const [id, ...rest] = process.argv.slice(2), c = CONNECTORS.find((x) => x.id === id);
if (!c) { console.error(`Connectors: ${CONNECTORS.map((x) => x.id).join(', ')}`); process.exit(2); }
const values = Object.fromEntries(rest.map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)])), typed = c.fields.find((f) => f.secret && values[f.key] && !values[f.key].startsWith('@'));
if (typed) { console.error(`${typed.key}: give the file as @/path`); process.exit(2); }
console.log(`Connection ${await addSource(await openDb(dataFile()), id, values, new Date())} added.`);
