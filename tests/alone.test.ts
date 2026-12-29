// The check a phone makes while Appano is closed, in an engine that knows nothing but the language itself.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { openDb } from '../src/desk/node.ts';
import { addSource } from '../src/core/db.ts';
import { codeTyped } from '../src/window/code.ts';
import { bundle } from '../tools/build.ts';

test('it reads the stores and says what is new, without a page', async () => {
  const db = await openDb(':memory:'); let rating = 0; const asked: string[] = [];
  await addSource(db, 'app-store-connect', { keyId: 'K' }, new Date());
  const invoke = async (cmd: string, a: any): Promise<unknown> => {
    if (cmd === 'db_all') return db.all(...(a.line as [string]));
    if (cmd === 'db_batch') return void await db.batch(a.list);
    if (cmd === 'door_open') return null;
    assert.equal(cmd, 'door_get'); asked.push(a.url);
    const body = a.url.includes('/customerReviews') ? { data: rating ? [{ id: 'r1', attributes: { rating, title: 'Hm', body: 'It stopped', reviewerNickname: 'x', createdDate: '2026-12-28T10:00:00Z', territory: 'TUR' } }] : [] } : /\/v1\/apps\?/.test(a.url) ? { data: [{ id: '1', attributes: { name: 'Inkwell', bundleId: 'a.b' } }] } : { data: [], results: [] };
    return { status: 200, body: JSON.stringify(body) };
  };
  const world = vm.createContext({ __TAURI__: { core: { invoke }, event: { listen: async () => undefined } } });
  vm.runInContext(bundle('desk/alone.ts'), world);
  const look = async (lang: string) => JSON.parse(JSON.stringify(await vm.runInContext(`check('${lang}')`, world)));
  assert.deepEqual(await look('tr'), [], 'the first read is history');
  assert.ok(asked.some((u) => u.includes('?limit=200&fields%5Bapps%5D=name%2CbundleId')), asked[0]);
  rating = 2; await db.run("UPDATE syncs SET next_at = '2000-01-01'");
  assert.deepEqual(await look('tr'), [{ title: 'Inkwell: 2 yıldız', body: 'Hm: It stopped' }]);
  await db.run("UPDATE syncs SET next_at = '2000-01-01'"); assert.deepEqual(await look('xx'), [], 'told once');
});

test('the lines in the code come by themselves', () => {
  let v = ''; for (const x of 'xlwnzzeyr3beq') { const n = codeTyped(v + x, v.length + 1, false); v = n.value; assert.equal(n.caret, v.length); }
  assert.equal(v, 'XLWN-ZZEY-R3BE');
  assert.equal(codeTyped('xlwn', 4, false).value, 'XLWN-'); assert.deepEqual(codeTyped('XLWN', 4, true), { value: 'XLWN', caret: 4 }, 'the line can be deleted');
  assert.deepEqual(codeTyped(' xlwn zzey r3be\n', 16, false), { value: 'XLWN-ZZEY-R3BE', caret: 14 }, 'pasted');
  assert.deepEqual(codeTyped('XLN-ZZEY-R3BE', 2, true), { value: 'XLNZ-ZEYR-3BE', caret: 2 }, 'one from the middle'); assert.deepEqual(codeTyped('XLWNZ-ZEY', 5, false), { value: 'XLWN-ZZEY-', caret: 6 });
  assert.deepEqual(codeTyped('', 0, true), { value: '', caret: 0 });
});
