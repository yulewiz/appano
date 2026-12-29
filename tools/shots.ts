// The pictures for the App Store: a road sign with the words, and the phone as the second board on the same posts.
//   node tools/shots.ts play [en-US|tr] [number]  the same for Google Play: store/play/raw/<lang>/N.png (1080 x 2400) -> store/play/shots/<lang>/N.png (1440 x 2560)
//   node tools/shots.ts [en-US|tr] [number]     store/raw/<lang>/N.png (1320 x 2868, from the simulator) -> store/shots/<lang>/N.png
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url)), CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const main = readFileSync(join(ROOT, 'src/window/main.ts'), 'utf8'), glyph = (k: string): string => new RegExp(`\\b${k}: '(<[^']+)'`).exec(main)![1]!;
const BELL = '<path d="M6 16V11a6 6 0 0112 0v5l1.6 2H4.400z"/><path d="M10 21h4"/>', KEY = '<circle cx="8" cy="15.500" r="4"/><path d="M11 12.500 19.500 4M16 7.500l2.500 2.500"/>', CARD = '<rect x="4" y="3.500" width="16" height="17" rx="2"/><path d="M8 16.500v-4M12 16.500v-8M16 16.500v-6"/>';
const Y = '#ffc917', B = '#151513', W = '#f0efe9';
/** Ground, sign, ink, and whether the sign points somewhere. */
const LOOK: [string, string, string, string, boolean?][] = [[B, Y, B, glyph('today')], [Y, B, Y, glyph('versions'), true], [W, Y, B, glyph('downloads')], [B, Y, B, glyph('reviews')], [W, B, Y, CARD], [Y, B, Y, BELL], [B, Y, B, KEY]];
const font = (x: string) => pathToFileURL(join(ROOT, `node_modules/@fontsource-variable/overpass/files/overpass-${x}-wght-normal.woff2`)).href;

/** Google Play wants pictures at most twice as tall as wide, and an Android phone has a small round camera. */
const PLAY = `body{width:1440px;height:2560px}.post{top:330px;margin:0 60px}.sign{left:132px;top:44px}.phone{top:604px;width:890px;padding:20px;border-radius:100px}.screen{border-radius:82px}.screen img{width:850px;height:1889px}.isle{width:32px;height:32px;top:24px}`;
const page = (lang: string, n: number, words: string, play: boolean): string => {
  const [ground, sign, ink, icon, arrow] = LOOK[n - 1]!, post = ground === B ? '#4b4a45' : ground === Y ? '#c89a00' : '#b9b7ae';
  return `<!doctype html><html lang="${lang.slice(0, 2)}"><meta charset="utf-8"><style>
@font-face{font-family:O;src:url(${font('latin-ext')});font-weight:100 900;unicode-range:U+0100-02FF,U+1E00-1EFF}@font-face{font-family:O;src:url(${font('latin')});font-weight:100 900;unicode-range:U+0000-00FF,U+0131,U+2000-206F}
*{box-sizing:border-box;margin:0}body{width:1320px;height:2868px;background:${ground};position:relative;overflow:hidden;font-family:O}
.post{position:absolute;top:400px;bottom:0;width:40px;background:${post}}
.sign{position:absolute;left:72px;top:104px;width:1176px;height:520px;background:${sign};color:${ink};border-radius:52px;display:flex;align-items:center;gap:52px;padding:0 ${arrow ? 170 : 64}px 0 70px;${arrow ? 'clip-path:path("M52 0H1000a52 52 0 0 1 40 18L1164 228a50 50 0 0 1 0 64L1040 502a52 52 0 0 1-40 18H52a52 52 0 0 1-52-52V52A52 52 0 0 1 52 0Z");' : ''}}
.sign svg.edge{position:absolute;inset:0}.sign .icon{flex:none;width:176px;height:176px}h1{flex:1;min-width:0;font-weight:900;line-height:1.03;letter-spacing:-.012em;padding-top:22px;text-wrap:balance}
.phone{position:absolute;left:50%;top:704px;transform:translateX(-50%);width:964px;padding:24px;background:#0b0b0a;border-radius:158px;box-shadow:0 0 0 5px #8b8880,0 0 0 9px #3a3935${ground === B ? ',0 0 0 11px #6d6a62' : ''}}
.screen{border-radius:134px;overflow:hidden;position:relative;display:block}.screen img{display:block;width:916px;height:1990px}.isle{position:absolute;left:50%;top:29px;transform:translateX(-50%);width:262px;height:76px;border-radius:38px;background:#000}
${play ? PLAY : ''}</style><div class="post" style="left:300px"></div><div class="post" style="right:300px"></div>
<div class="sign"><svg class="edge" width="1176" height="520" fill="none" stroke="${ink}" stroke-width="10">${arrow ? '<path d="M58 20H994a36 36 0 0 1 28 13L1142 236a38 38 0 0 1 0 48L1022 487a36 36 0 0 1-28 13H58a38 38 0 0 1-38-38V58A38 38 0 0 1 58 20Z"/>' : '<rect x="20" y="20" width="1136" height="480" rx="36"/>'}</svg>
<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.300" stroke-linecap="round" stroke-linejoin="round">${icon}</svg><h1>${words}</h1></div>
<div class="phone"><div class="screen"><img src="${pathToFileURL(join(ROOT, `${play ? 'store/play' : 'store'}/raw/${lang}/${n}.png`)).href}"><div class="isle"></div></div></div><script>document.fonts.ready.then(() => { const h = document.querySelector('h1'); for (let n = 138; n > 80; n -= 2) { h.style.fontSize = n + 'px'; if (h.scrollWidth <= h.clientWidth && h.offsetHeight <= 3 * n * 1.03 + 24 && h.offsetHeight < 424) break; } });</script></html>`;
};

const args = process.argv.slice(2), play = args[0] === 'play', [only, one] = play ? args.slice(1) : args, HOME = play ? 'store/play' : 'store', [W0, H0] = play ? [1440, 2560] : [1320, 2868];
for (const lang of ['en-US', 'tr']) {
  if (only && only !== lang) continue;
  const words = JSON.parse(readFileSync(join(ROOT, `store/${lang}.json`), 'utf8')).shots as string[]; mkdirSync(join(ROOT, `${HOME}/shots/${lang}`), { recursive: true });
  words.forEach((w, i) => {
    if (one && Number(one) !== i + 1) return;
    const file = join(tmpdir(), `appano-${lang}-${i + 1}.html`), out = join(ROOT, `${HOME}/shots/${lang}/${i + 1}.png`); writeFileSync(file, page(lang, i + 1, w, play));
    const r = spawnSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', `--user-data-dir=${join(tmpdir(), 'appano-chrome')}`, '--force-device-scale-factor=1', `--window-size=${W0},${H0}`, '--virtual-time-budget=2500', `--screenshot=${out}`, pathToFileURL(file).href], { encoding: 'utf8', timeout: 60_000 });
    rmSync(file); if (r.status !== 0) throw new Error(r.stderr.slice(-400)); console.log(out.slice(ROOT.length));
  });
}
