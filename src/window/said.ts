// The words for what is new. The same ones in the window, in a notification, and on a phone while Appano is closed.
import type { Moment } from '../core/firsts.ts';
import type { News } from '../core/news.ts';
import type { Key, speaker } from './text.ts';

const STORE: Record<string, string> = { 'app-store': 'App Store', 'google-play': 'Google Play' };
export const storeName = (s: string): string => STORE[s] ?? s;
/** Where the developer answers and reads the reasons, not where people download. */
const DESK: Record<string, string> = { 'app-store': 'App Store Connect', 'google-play': 'Play Console' };
export const deskName = (s: string): string => DESK[s] ?? storeName(s);
export const STATE_SAID = { in_review: 'tInReview', rejected: 'tRejected', approved: 'tApproved', live: 'tLive', rolling_out: 'tRolling', halted: 'tHalted' } as Record<string, Key>;
const NOTE = { rejected: 'rejectedNote', approved: 'approvedNote', halted: 'haltedNote' } as Record<string, Key>;

export function teller({ t, place }: ReturnType<typeof speaker>) {
  /** A small thing worth a smile, in one line. */
  const said = (m: Moment): string => (m.kind === 'first' ? t('firstOne') : m.kind === 'place' ? t('mPlace', { p: place(m.country) }) : m.kind === 'review' ? t('mReview', { p: place(m.country) }) : t(({ total: 'mTotal', week: 'mWeek', day: 'mDay' } as const)[m.kind], { n: m.count }));
  const told = (x: News): { title: string; body: string } => {
    if (x.kind === 'state') return { title: t(STATE_SAID[x.state], { a: x.app, v: x.version }), body: `${storeName(x.store)}${NOTE[x.state] ? `. ${t(NOTE[x.state], { s: deskName(x.store) })}` : ''}` };
    if (x.kind === 'reviews') return { title: t('tNew', { a: x.app, n: x.count }), body: t('worst', { n: x.worst }) };
    if (x.kind === 'moment') return { title: said(x.moment), body: `${x.app}, ${storeName(x.moment.store)}` };
    if (x.kind === 'changed') return { title: t('tChanged', { a: x.app }), body: `${x.was === x.review.rating ? t('wordsTo', { y: x.was }) : t('starsTo', { x: x.was, y: x.review.rating })}. ${x.review.body}`.slice(0, 180) };
    return { title: t('tStars', { a: x.app, n: x.review.rating }), body: `${x.review.title ? `${x.review.title}: ` : ''}${x.review.body}`.slice(0, 180) };
  };
  return { said, told };
}
