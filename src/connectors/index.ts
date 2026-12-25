import type { Connector } from '../core/types.ts';
import { appStore } from './appStore.ts';
import { googlePlay } from './googlePlay.ts';

/** Every connector Appano ships with. A new one is one file plus one line here. */
export const CONNECTORS: Connector[] = [appStore, googlePlay];
