// Pictures of the real app on Windows, for the Microsoft Store. The page of WebView2 is driven through its debugging port,
// with made up apps only. Used by .github/workflows/windows-try.yml:
//   node tools/winshots.ts <Appano.exe>   -> store/win/raw/<lang>/N.png (2480 x 1640, the page without the frame of the window)
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const exe = process.argv[2]!, PORT = 9333, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One line to the page: send a command, get its answer. */
const line = async (): Promise<{ ask: (method: string, params?: object) => Promise<any>; close: () => void }> => {
  for (let i = 0; i < 60; i++) {
    const pages = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json() as Promise<{ type: string; webSocketDebuggerUrl: string }[]>).catch(() => []);
    const page = pages.find((p) => p.type === 'page');
    if (page) {
      const ws = new WebSocket(page.webSocketDebuggerUrl), open = new Map<number, (v: any) => void>(); let n = 0;
      await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
      ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); open.get(m.id)?.(m); open.delete(m.id); };
      return { ask: (method, params = {}) => new Promise((yes, no) => { const id = ++n; open.set(id, (m) => m.error ? no(new Error(`${method}: ${m.error.message}`)) : yes(m.result)); ws.send(JSON.stringify({ id, method, params })); }), close: () => ws.close() };
    }
    await wait(500);
  }
  spawnSync('powershell', ['-Command', `Get-CimInstance Win32_Process | Where-Object Name -match 'appano|webview2' | Format-List Name, ProcessId, CommandLine | Out-String -Width 2000; netstat -ano | Select-String ${PORT}`], { stdio: 'inherit' });
  throw new Error('The window did not open its door');
};

for (const lang of ['en-US', 'tr']) {
  const out = `store/win/raw/${lang}`, home = mkdtempSync(join(tmpdir(), 'appano-')); mkdirSync(out, { recursive: true });
  // The arguments of WebView2 come from a policy of the machine: the door, and the language of its own date fields.
  spawnSync('reg', ['add', 'HKLM\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments', '/v', 'Appano.exe', '/t', 'REG_SZ', '/d', `--remote-debugging-port=${PORT} --remote-allow-origins=* --lang=${lang}`, '/f'], { stdio: 'inherit' });
  const app = spawn(exe, { env: { ...process.env, APPANO_DB: join(home, 'appano.db'), WEBVIEW2_USER_DATA_FOLDER: join(home, 'view') }, stdio: 'inherit' });
  app.on('exit', (code, signal) => console.log('Appano is gone', code, signal));
  try {
    const { ask, close } = await line();
    const run = async (js: string) => { const r = await ask('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(`${js}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`); await wait(900); return r.result.value; };
    const shot = async (n: number) => { await run('document.activeElement?.blur(); 1'); writeFileSync(`${out}/${n}.png`, Buffer.from((await ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); console.log(lang, n, await run('location.hash + " " + document.body.innerText.slice(0, 90).replace(/\\s+/g, " ")')); };
    const light = `document.documentElement.dataset.theme = 'light'; 1`;
    // The language of the page comes from the browser, set for certain before the page starts again.
    await ask('Emulation.setUserAgentOverride', { userAgent: await run('navigator.userAgent'), acceptLanguage: lang });
    await ask('Emulation.setDeviceMetricsOverride', { width: 1240, height: 820, deviceScaleFactor: 2, mobile: false });
    // The first page is ready when it offers the made up apps.
    const ready = async () => { for (let i = 0; i < 30; i++) { if (await run(`!!document.querySelector('[data-demo=on]')`)) return; await wait(500); } throw new Error('The first page stayed empty: ' + await run('document.documentElement.outerHTML.slice(0, 1500)')); };
    await ask('Page.enable'); await ready(); await ask('Page.reload'); await wait(1500); await ready();
    console.log(await run('document.documentElement.lang + " " + navigator.language'));
    await run(light); await shot(6);
    await run(`document.querySelector('[data-demo=on]').click(); 1`); await wait(2000); await run(light); await shot(1);
    let n = 2; for (const h of ['versions', 'downloads', 'reviews']) { await run(`location.hash = '${h}'; 1`); await shot(n++); }
    await run(`location.hash = 'versions'; 1`); await run(`document.querySelector('[data-card]').click(); 1`); await wait(1000); await shot(5);
    close();
  } finally { spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f']); await wait(2000); }
}
