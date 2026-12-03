// 學號 studentNumber（D-44、D-62）：選填、1–20 字英數字、以文字保存；學生與收據 items 一致（雙向驗證不放寬）。
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { doc, setDoc } from 'firebase/firestore';
import * as cmd from './commands.js';
import { RECEIPT, USERS, assertFails, assertSucceeds, commit, dbAs, loadSeed, readRaw, setupEnv, tamper } from './helpers.js';

const SC01 = { w: 'WS-SC01', c: 'CLASS-606-SC01' };
let env;

before(async () => { env = await setupEnv('student-number'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const owner = () => dbAs(env, USERS.sc01);
const one = (n = 16, extra = {}) => ({ studentId: `S${n}`, enrollmentId: `E${n}`, displayName: `虛構學生 ${n}`, seatNo: n, ...extra });
const STU = /\/students\/[^/]+$/;
const add = async (students) => (await cmd.rosterAdd(env, USERS.sc01, { ...SC01, students })).writes;

describe('學號：允許', () => {
  it('沒有學號（null）；英數字 1 字、20 字；開頭為 0 的文字學號保留原樣', async () => {
    await assertSucceeds(commit(owner(), await add([one(16)])));
    await assertSucceeds(commit(owner(), await add([one(17, { studentNumber: '7' })])));
    await assertSucceeds(commit(owner(), await add([one(18, { studentNumber: 'A1234567890123456789' })])));
    await assertSucceeds(commit(owner(), await add([one(19, { studentNumber: '0012345' })])));
    assert.equal((await readRaw(env, `workspaces/${SC01.w}/students/S19`)).studentNumber, '0012345');
    assert.equal((await readRaw(env, `workspaces/${SC01.w}/students/S16`)).studentNumber, null);
  });

  it('一批 4 人都有學號', async () => {
    const four = [16, 17, 18, 19].map((n) => one(n, { studentNumber: `N${n}` }));
    await assertSucceeds(commit(owner(), await add(four)));
  });
});

describe('學號：拒絕', () => {
  it('格式錯誤：空字串、21 字、含空白或符號、全形數字、數字型別、布林', async () => {
    for (const v of ['', 'A12345678901234567890', '12 34', '12-34', '１２３', 12345, true]) {
      await assertFails(commit(owner(), await add([one(16, { studentNumber: v })])), String(v));
    }
  });

  it('學生文件的學號與收據 items 不一致（竄改學生端、竄改收據端）', async () => {
    const w1 = await add([one(16, { studentNumber: 'A001' })]);
    await assertFails(commit(owner(), tamper.patch(w1, STU, (x) => ({ ...x, studentNumber: 'A002' }))));
    await assertFails(commit(owner(), tamper.patch(w1, STU, (x) => ({ ...x, studentNumber: null }))));
    await assertFails(commit(owner(), tamper.patch(w1, RECEIPT, (x) => ({ ...x, intent: { ...x.intent, items: x.intent.items.map((it) => ({ ...it, studentNumber: 'A999' })) } }))));
    await assertSucceeds(commit(owner(), w1));
  });

  it('學生文件缺少 studentNumber 欄位、或 items 少了 studentNumber（欄位必須存在）', async () => {
    const w1 = await add([one(16)]);
    await assertFails(commit(owner(), tamper.patch(w1, STU, (x) => { const { studentNumber, ...rest } = x; void studentNumber; return rest; })));
    await assertFails(commit(owner(), tamper.patch(w1, RECEIPT, (x) => ({ ...x, intent: { ...x.intent, items: x.intent.items.map(({ studentNumber, ...it }) => { void studentNumber; return it; }) } }))));
  });

  it('不能直接修改既有學生的學號（學生文件不能 update）', async () => {
    await commit(owner(), await add([one(16, { studentNumber: 'A001' })]));
    const cur = await readRaw(env, `workspaces/${SC01.w}/students/S16`);
    await assertFails(setDoc(doc(owner(), `workspaces/${SC01.w}/students/S16`), { ...cur, studentNumber: 'B002' }));
  });

  it('其他老師以學號建立學生到別人的空間', async () => {
    await assertFails(commit(dbAs(env, USERS.multi), (await cmd.rosterAdd(env, USERS.multi, { ...SC01, students: [one(16, { studentNumber: 'A001' })] })).writes));
  });
});
