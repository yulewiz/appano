import type { Connector } from '../src/core/types.ts';
import { context } from '../src/host/context.ts';

/** A context whose network is a table: "path?query" (or path) → answer. Unknown paths answer 404. Every call is recorded. */
export function fake(connector: Connector, values: Record<string, string>, table: Record<string, unknown>, now = '2026-12-25T09:00:00Z') {
  const calls: URL[] = [];
  const f = (async (u: URL) => {
    calls.push(u);
    const a = table[u.pathname + u.search] ?? table[u.pathname];
    if (a === undefined) return new Response('{}', { status: 404 });
    if (typeof a === 'number') return new Response('{}', { status: a });
    return new Response(typeof a === 'string' || a instanceof Uint8Array ? (a as BodyInit) : JSON.stringify(a));
  }) as unknown as typeof fetch;
  return { calls, ctx: context({ connector, values, sign: async () => ({ Authorization: 'Bearer test' }), fetch: f, now: () => new Date(now) }) };
}
