// The desk inside the desktop app. The native side (src-tauri) holds the database file, the secrets and the network. This
// file only passes the questions on, the rules are the same ones the local server uses.
import { CONNECTORS } from '../connectors/index.ts';
import { mend, migrate, type Db } from '../core/db.ts';
import { fillDemo } from '../core/demo.ts';
import { ConnectorError, type Connector, type Context } from '../core/types.ts';
import { fields, reply } from '../host/context.ts';
import { api, type Ask, type Desk } from './api.ts';

interface Native { core: { invoke<T>(cmd: string, args?: object): Promise<T> }; event: { listen(name: string, f: () => void): Promise<unknown> } }
const { core, event } = (globalThis as unknown as { __TAURI__: Native }).__TAURI__;

/** Trouble from the native side is the same trouble the connectors know. */
const door = <T>(cmd: string, args: object): Promise<T> => core.invoke<T>(cmd, args).catch((e) => { throw e && typeof e === 'object' && 'trouble' in e ? new ConnectorError(e.trouble, e.message) : new Error(String(e)); });

const context = (c: Connector, values: Record<string, string>, who: { source: number } | { attempt: number }): Context => ({
  now: () => new Date(),
  field: fields(c, values),
  async get(url, query) {
    // No URL class: this also runs where there is no page, see alone.ts.
    const q = Object.entries(query ?? {}).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
    const r = await door<{ status: number; body: string; after?: string | null }>('door_get', { ...who, url: q ? `${url}${url.includes('?') ? '&' : '?'}${q}` : url });
    return reply(c.name, r.status, r.body, r.after);
  },
});

const base = (demo: boolean): Db => ({ run: (...line) => core.invoke('db_batch', { demo, list: [line] }), all: (...line) => core.invoke('db_all', { demo, line }), batch: (list) => core.invoke('db_batch', { demo, list }) });
const db = base(false);
const desk: Desk = {
  db,
  async saved(s, c) { await door('door_open', { source: s.id, connector: c.id, fields: s.fields }); return context(c, s.fields, { source: s.id }); },
  async attempt(c, values) {
    const attempt = await door<number>('door_try', { connector: c.id, values });
    return { ctx: context(c, values, { attempt }), keep: (source) => door('door_keep', { attempt, source }) };
  },
  forget: (source, c) => door('door_forget', { source, connector: c.id }),
  handOver: (list) => door('hand_over', { list: list.map((s) => [s.id, s.connector, s.fields]) }),
  handSend: () => door('hand_send', {}),
  handShow: () => door('hand_show', {}),
  async handIn(code, file) {
    const got = await door<{ attempt: number; connector: string; fields: Record<string, string> }[]>('hand_in', { code, file });
    return got.flatMap((x) => { const connector = CONNECTORS.find((c) => c.id === x.connector); return connector ? [{ connector, fields: x.fields, ctx: context(connector, x.fields, { attempt: x.attempt }), keep: (source: number) => door<void>('door_keep', { attempt: x.attempt, source }) }] : []; });
  },
  handDone: () => door('hand_done', {}),
};

/** The user's own board, ready to be asked. */
export async function open(): Promise<Ask> { await migrate(db); await mend(db, new Date()); return api(desk); }

/** Made up apps in a database that lives in memory. No door is ever opened from here. */
let made: Ask | null = null;
async function demo(): Promise<Ask> {
  if (made) return made;
  const d = base(true), no = (): never => { throw new ConnectorError('missing', 'Made up apps have no connection'); };
  await migrate(d); await fillDemo(d, new Date());
  return (made = api({ db: d, demo: true, saved: no, attempt: no, forget: no }));
}

/** `may`: the phone lets Appano look while it is closed. `at`: the last time it did. */
export interface Bell { state: 'ask' | 'on' | 'off'; may: boolean; at: number | null }

export async function start(on: { refresh(force: boolean): void; handed(): void; words: Record<string, string> }): Promise<{ ask: Ask; demo(): Promise<Ask>; platform: string; notify(title: string, body: string): void; ring(how: 'look' | 'ask' | 'settings'): Promise<Bell | null> }> {
  const ask = await open();
  await event.listen('tick', () => on.refresh(false)); await event.listen('refresh', () => on.refresh(true));
  await event.listen('handed', on.handed); if (await core.invoke<boolean>('hand_waiting')) setTimeout(on.handed, 0);
  void core.invoke('menus', { words: on.words });
  document.addEventListener('click', (e) => { const a = (e.target as Element).closest<HTMLAnchorElement>('a[target=_blank]'); if (a) { e.preventDefault(); void core.invoke('open_page', { url: a.href }); } });
  return { ask, demo, platform: await core.invoke<string>('platform'), notify: (title, body) => void core.invoke('notify', { title, body }), ring: (how) => core.invoke<Bell | null>('ring', { how }) };
}
