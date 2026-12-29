import type { Connector } from '../src/core/types.ts';
import { DOWNLOAD, type Board } from '../src/core/views.ts';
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

/** A board made by hand: the short history says the same as its numbers, like the one the database gives. */
export function whole(b: Omit<Board, 'arrivals'> & { arrivals?: Board['arrivals'] }): Board {
  const by = new Map<string, Board['history']['days'][number]>();
  for (const m of b.metrics) if (DOWNLOAD.has(m.name)) { const k = `${m.store}|${m.productId}|${m.day}`; by.set(k, { store: m.store, productId: m.productId, day: m.day, value: (by.get(k)?.value ?? 0) + m.value, seenAt: null }); }
  return { arrivals: [], ...b, history: { ...b.history, days: b.history.days.length ? b.history.days : [...by.values()] } };
}
