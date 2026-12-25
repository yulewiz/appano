import { ConnectorError, type Check, type Connector, type Context, type Product } from './types.ts';

/** Tries every capability with a real read, one by one, so the user sees which permission is missing. */
export async function check(c: Connector, ctx: Context, product: Product): Promise<Check[]> {
  const since = new Date(ctx.now().getTime() - 3 * 864e5).toISOString().slice(0, 10), out: Check[] = [];
  for (const capability of c.capabilities) {
    try { await c.read(ctx, capability, product, since); out.push({ capability, ok: true }); }
    catch (e) { if (!(e instanceof ConnectorError)) throw e; out.push({ capability, ok: false, trouble: e.trouble, message: e.message }); }
  }
  return out;
}
