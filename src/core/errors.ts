import { ConnectorError, type Reply, type Trouble } from './types.ts';

/** Turns an HTTP status into something a person can act on. Never puts the response body of an auth error in the message. */
export function ensure(r: Reply, what: string): Reply {
  if (r.status >= 200 && r.status < 300) return r;
  const t: Trouble = r.status === 401 ? 'auth' : r.status === 403 ? 'permission' : r.status === 404 ? 'absent' : r.status === 429 ? 'quota' : r.status >= 500 ? 'network' : 'schema';
  throw new ConnectorError(t, `${what}: ${{ auth: 'the key was not accepted', permission: 'this key may not read it', missing: 'a field is empty', absent: 'not found', quota: 'too many requests, try later', network: 'the service did not answer', schema: `unexpected answer (${r.status})` }[t]}`, t === 'quota' || t === 'network' ? r.after : undefined);
}
