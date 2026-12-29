// The desk on Node, for the local server, the tools and the tests. The desktop app has its own (shell.ts and src-tauri).
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrate, type Db } from '../core/db.ts';
import { ConnectorError } from '../core/types.ts';
import { context } from '../host/context.ts';
import { signer } from '../host/sign.ts';
import type { Desk } from './api.ts';

export const dataFile = (): string => process.env.APPANO_DB ?? join(homedir(), 'Library', 'Application Support', 'Appano', 'appano.db');

export async function openDb(file: string): Promise<Db> {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const d = new DatabaseSync(file);
  d.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000');
  const db: Db = {
    async run(sql, ...v) { d.prepare(sql).run(...v); },
    async all<T>(sql: string, ...v: (string | number | null)[]) { return d.prepare(sql).all(...v) as T[]; },
    async batch(list) { d.exec('BEGIN IMMEDIATE'); try { for (const [sql, ...v] of list) d.prepare(sql).run(...v); d.exec('COMMIT'); } catch (e) { d.exec('ROLLBACK'); throw e; } },
  };
  await migrate(db);
  return db;
}

/** Secrets never enter the database. */
export interface Vault { put(name: string, value: string): Promise<void>; get(name: string): Promise<string>; drop(name: string): Promise<void> }

/** `security` reads its command from standard input, so a secret never shows up in the list of running programs. */
const security = (line: string): Promise<string> => new Promise((ok, no) => {
  const p = execFile('/usr/bin/security', ['-i'], (e, out, err) => (e || /^security: /m.test(err) ? no(new Error('The keychain refused')) : ok(out)));
  p.stdin!.end(`${line}\n`);
});
export const keychain: Vault = {
  async put(n, v) { await security(`add-generic-password -U -s Appano -a ${n} -w ${Buffer.from(v).toString('base64')}`); },
  async get(n) { return Buffer.from((await security(`find-generic-password -s Appano -a ${n} -w`)).trim(), 'base64').toString(); },
  async drop(n) { await security(`delete-generic-password -s Appano -a ${n}`).catch(() => undefined); },
};
export const memory = (): Vault => { const m = new Map<string, string>(); return { async put(n, v) { m.set(n, v); }, async get(n) { const v = m.get(n); if (v === undefined) throw new Error('No such secret'); return v; }, async drop(n) { m.delete(n); } }; };

/** A stored field that starts with @ is a path: the file stays where it is and is read when needed. */
export const fromFile = (path: string): string => { try { return readFileSync(path.slice(1).replace(/^~/, homedir()), 'utf8'); } catch { throw new ConnectorError('auth', 'The key could not be read'); } };

export const nodeDesk = (db: Db, vault: Vault): Desk => ({
  db,
  async saved(s, connector) {
    const values: Record<string, string> = { ...s.fields };
    for (const f of connector.fields) if (f.secret) values[f.key] = values[f.key]?.startsWith('@') ? fromFile(values[f.key]) : await vault.get(`${s.id}.${f.key}`).catch(() => '');
    return context({ connector, values, sign: signer() });
  },
  async attempt(connector, values) {
    return { ctx: context({ connector, values, sign: signer() }), async keep(id) { for (const f of connector.fields) if (f.secret) await vault.put(`${id}.${f.key}`, values[f.key]); } };
  },
  async forget(id, connector) { for (const f of connector.fields) if (f.secret) await vault.drop(`${id}.${f.key}`); },
});
