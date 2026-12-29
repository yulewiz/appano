// The local server with made up apps, no key needed:  npm run demo
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fillDemo } from '../src/core/demo.ts';
import { memory, openDb } from '../src/desk/node.ts';
import { serve } from '../src/desk/server.ts';

const file = join(tmpdir(), 'appano-demo.db'); for (const x of ['', '-wal', '-shm']) rmSync(file + x, { force: true });
const db = await openDb(file); await fillDemo(db, new Date());
const s = serve(db, memory()); s.listen(Number(process.env.PORT ?? 4518), '127.0.0.1', () => console.log('Appano with made up apps: http://127.0.0.1:' + (s.address() as { port: number }).port));
