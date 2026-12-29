/** The hand-over code while it is typed: capital letters in groups of four, the lines between them come by themselves. */
export function codeTyped(value: string, caret: number, deleting: boolean): { value: string; caret: number } {
  const clean = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12), all = clean(value), left = clean(value.slice(0, caret)).length;
  // While deleting, a line at the end would come back for ever.
  const lines = (n: number) => Math.min(2, deleting ? Math.max(0, Math.ceil(n / 4) - 1) : Math.floor(n / 4));
  const groups = all.match(/.{1,4}/g) ?? [], end = !deleting && all.length % 4 === 0 && all.length > 0 && all.length < 12 ? '-' : '';
  return { value: groups.join('-') + end, caret: left + lines(left) };
}
