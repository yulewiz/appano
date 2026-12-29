// What a phone does while Appano is closed: asks the stores like the window would, and gives back what is worth a
// notification. It runs without a page (src-tauri/src/alone.rs), so nothing here may need more than plain JavaScript.
import { news } from '../core/news.ts';
import type { Board } from '../core/views.ts';
import { teller } from '../window/said.ts';
import { LANGS, speaker, type Lang } from '../window/text.ts';
import { open } from './shell.ts';

export async function check(lang: string): Promise<{ title: string; body: string }[]> {
  const ask = await open(), before: Board = await ask('/api/board');
  if (!before.sources.length) return [];
  // Out of time or not, what was read until then counts.
  try { await ask('/api/sync', {}); } catch { /* the window says what is wrong with a connection */ }
  return news(before, await ask('/api/board')).slice(0, 5).map(teller(speaker(lang in LANGS ? lang as Lang : 'en')).told);
}
