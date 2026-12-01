// 上課日曆（D-42）：學期起訖 settings/terms、例外日 calendarDays/{date}。
// 每個欄位都有允許與拒絕案例；受控寫入樣板（少一份文件、版本跳號、偽造身分、寫入他人空間、delete）一律拒絕。
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collection, deleteDoc, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import * as cmd from './commands.js';
import { AUDIT, EVENT, RECEIPT, REVISION, USERS, assertFails, assertSucceeds, commit, dbAs, loadSeed, readRaw, setupEnv, tamper } from './helpers.js';

const W = 'ws_seed-teacher-multi';
let env;

before(async () => { env = await setupEnv('calendar'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const me = () => dbAs(env, USERS.multi);
const term = (o = {}, u = USERS.multi) => cmd.termSet(env, u, { w: W, termId: '115-2', startDate: '2027-02-11', endDateExclusive: '2027-07-01', label: '115 下學期', ...o });
const day = (o = {}, u = USERS.multi) => cmd.calendarDaySet(env, u, { w: W, date: '2027-02-28', type: 'holiday', label: '和平紀念日（虛構）', ...o });
const put = async (builder, u = USERS.multi) => commit(dbAs(env, u), (await builder).writes);
const TERMS = /\/settings\/terms$/;
const DAY = /\/calendarDays\/[^/]+$/;
function patchTarget(writes, re, fn) {
  const w2 = tamper.patch(writes, re, fn);
  const target = w2.find((x) => re.test(x.path));
  return tamper.patch(w2, REVISION, (x) => ({ ...x, after: target.data }));
}

describe('term.set（settings/terms）', () => {
  it('允許：建立第一個學期、加入第二個、修改、撤回（removed）', async () => {
    await assertSucceeds(put(term({ termId: '115-1', startDate: '2026-08-30', endDateExclusive: '2027-01-21', label: '115 上學期' })));
    await assertSucceeds(put(term()));
    await assertSucceeds(put(term({ label: '115 下學期（改）' })));
    await assertSucceeds(put(term({ status: 'removed', startDate: null, endDateExclusive: null, label: null })));
    const t = await readRaw(env, `workspaces/${W}/settings/terms`);
    assert.deepEqual(Object.keys(t.terms).sort(), ['115-1', '115-2']);
    assert.equal(t.terms['115-2'].status, 'removed');
    assert.equal(t.version, 4);
  });

  it('拒絕：學期 ID 格式錯誤、開始不早於結束、超過 200 天、名稱空白或過長、日期格式錯誤、非閏年 2/29', async () => {
    for (const o of [
      { termId: '115-3' }, { termId: '115' },
      { startDate: '2027-07-01', endDateExclusive: '2027-07-01' },
      { startDate: '2027-07-02', endDateExclusive: '2027-07-01' },
      { startDate: '2027-01-01', endDateExclusive: '2027-07-21' }, // 201 天
      { label: '' }, { label: '   ' }, { label: 'x'.repeat(31) }, { label: 7 },
      { startDate: '2027/02/11' }, { endDateExclusive: '2027-02-30' },
      { startDate: '2027-02-29', endDateExclusive: '2027-07-01' },
    ]) {
      await assertFails(put(term(o)));
    }
  });

  it('允許：剛好 200 天；閏年 2/29', async () => {
    await assertSucceeds(put(term({ startDate: '2027-01-01', endDateExclusive: '2027-07-20' })));
    await assertSucceeds(put(term({ termId: '116-2', startDate: '2028-02-29', endDateExclusive: '2028-07-01' })));
  });

  it('拒絕：removed 時仍帶日期或名稱；未知狀態；多一個欄位', async () => {
    await put(term());
    await assertFails(put(term({ status: 'removed' })));
    await assertFails(put(term({ status: 'paused' })));
    const b = await term({ termId: '116-1' });
    await assertFails(commit(me(), patchTarget(b.writes, TERMS, (x) => ({ ...x, terms: { ...x.terms, '116-1': { ...x.terms['116-1'], room: 'A' } } }))));
  });

  it('拒絕：一次變動兩個學期；變動的學期不是收據中的 termId；改到其他欄位', async () => {
    await put(term());
    const b = await term({ termId: '116-1', startDate: '2027-08-30', endDateExclusive: '2028-01-21', label: '116 上' });
    await assertFails(commit(me(), patchTarget(b.writes, TERMS, (x) => ({ ...x, terms: { ...x.terms, '115-2': { ...x.terms['115-2'], label: '偷改' } } }))));
    await assertFails(commit(me(), patchTarget(b.writes, TERMS, (x) => ({ ...x, owner: 'x' }))));
    // 收據說 116-1，目標卻改 115-2
    const c = await term({ label: '改' });
    await assertFails(commit(me(), tamper.patch(c.writes, RECEIPT, (x) => ({ ...x, intent: { ...x.intent, termId: '116-1' } }))));
  });

  it('拒絕：收據 intent 與寫入不一致；少一份樣板文件；版本跳號；他人空間；其他老師與平台管理者', async () => {
    const b = await term();
    await assertFails(commit(me(), tamper.patch(b.writes, RECEIPT, (x) => ({ ...x, intent: { ...x.intent, label: '不同' } }))));
    for (const re of [REVISION, RECEIPT, EVENT, AUDIT]) await assertFails(commit(me(), tamper.drop(b.writes, re)));
    await assertFails(commit(me(), patchTarget(b.writes, TERMS, (x) => ({ ...x, version: 2 }))));
    for (const u of [USERS.sc01, USERS.admin]) {
      await assertFails(commit(dbAs(env, u), (await cmd.termSet(env, u, { w: W, termId: '115-2', startDate: '2027-02-11', endDateExclusive: '2027-07-01', label: 'x' })).writes));
    }
  });

  it('讀取：只有主人；不能刪除；settings 不能列出', async () => {
    await put(term());
    await assertSucceeds(getDoc(doc(me(), `workspaces/${W}/settings/terms`)));
    for (const u of [USERS.sc01, USERS.admin, USERS.nobody]) await assertFails(getDoc(doc(dbAs(env, u), `workspaces/${W}/settings/terms`)));
    await assertFails(deleteDoc(doc(me(), `workspaces/${W}/settings/terms`)));
    await assertFails(getDocs(collection(me(), `workspaces/${W}/settings`)));
  });
});

describe('calendarDay.set（calendarDays/{date}）', () => {
  it('允許：假日、停課、活動、補課日（比照星期 1–7）、修改、撤回', async () => {
    await assertSucceeds(put(day()));
    await assertSucceeds(put(day({ date: '2027-04-05', type: 'no-school', label: '停課（虛構）' })));
    await assertSucceeds(put(day({ date: '2027-05-01', type: 'event', label: '運動會（虛構）' })));
    await assertSucceeds(put(day({ date: '2027-06-05', type: 'makeup', makeupWeekday: 5, label: '補課（虛構）' })));
    await assertSucceeds(put(day({ date: '2027-06-06', type: 'makeup', makeupWeekday: 7, label: '補課（虛構）' })));
    await assertSucceeds(put(day({ label: '改名（虛構）' })));
    await assertSucceeds(put(day({ status: 'removed', type: null, label: null })));
    assert.equal((await readRaw(env, `workspaces/${W}/calendarDays/2027-02-28`)).version, 3);
  });

  it('拒絕：未知類型、補課日沒有或超出星期、非補課日帶星期、名稱空白或過長、removed 仍帶內容', async () => {
    for (const o of [
      { type: 'vacation' }, { type: 'makeup' }, { type: 'makeup', makeupWeekday: 0 }, { type: 'makeup', makeupWeekday: 8 },
      { type: 'makeup', makeupWeekday: '5' }, { type: 'holiday', makeupWeekday: 3 }, { label: '' }, { label: 'x'.repeat(31) },
      { status: 'removed' }, { status: 'removed', type: null }, { status: 'other' },
    ]) {
      await assertFails(put(day(o)));
    }
  });

  it('拒絕：日期格式或各月天數錯誤、文件 ID 與 date 不一致、多一個欄位', async () => {
    for (const date of ['2027-02-30', '2027-13-01', '2027-4-05', '20270405']) await assertFails(put(day({ date })));
    const b = await day();
    await assertFails(commit(me(), patchTarget(b.writes, DAY, (x) => ({ ...x, date: '2027-03-01' }))));
    await assertFails(commit(me(), patchTarget(b.writes, DAY, (x) => ({ ...x, periods: [1, 2] }))));
  });

  it('拒絕：收據 intent 不一致、少一份樣板文件、版本跳號、他人空間、偽造身分；delete', async () => {
    const b = await day();
    await assertFails(commit(me(), tamper.patch(b.writes, RECEIPT, (x) => ({ ...x, intent: { ...x.intent, type: 'event' } }))));
    for (const re of [REVISION, RECEIPT, EVENT, AUDIT]) await assertFails(commit(me(), tamper.drop(b.writes, re)));
    await assertFails(commit(me(), patchTarget(b.writes, DAY, (x) => ({ ...x, version: 2 }))));
    await assertFails(commit(me(), tamper.patch(b.writes, RECEIPT, (x) => ({ ...x, principalId: USERS.sc01.uid }))));
    for (const u of [USERS.sc01, USERS.admin]) {
      await assertFails(commit(dbAs(env, u), (await cmd.calendarDaySet(env, u, { w: W, date: '2027-02-28' })).writes));
    }
    await put(day());
    await assertFails(deleteDoc(doc(me(), `workspaces/${W}/calendarDays/2027-02-28`)));
  });

  it('讀取：主人可依日期區間列出；其他人一律拒絕', async () => {
    await put(day());
    await put(day({ date: '2027-03-01', label: '補假（虛構）' }));
    const q = query(collection(me(), `workspaces/${W}/calendarDays`), where('date', '>=', '2027-02-01'), where('date', '<', '2027-03-01'));
    const snap = await assertSucceeds(getDocs(q));
    assert.equal(snap.size, 1);
    for (const u of [USERS.sc01, USERS.admin, USERS.nobody]) {
      await assertFails(getDoc(doc(dbAs(env, u), `workspaces/${W}/calendarDays/2027-02-28`)));
      await assertFails(getDocs(collection(dbAs(env, u), `workspaces/${W}/calendarDays`)));
    }
  });

  it('舊的 calendar/{year} 路徑仍一律拒絕（D-42 不使用）', async () => {
    await assertFails(getDoc(doc(me(), `workspaces/${W}/calendar/2027`)));
  });
});

describe('存取次數與運算式上限（D-42 新命令）', () => {
  it('學期與例外日的受控寫入在上限內：主人連續修改 5 次都成功', async () => {
    for (let k = 0; k < 5; k++) {
      await assertSucceeds(put(term({ label: `115 下學期 ${k}` })));
      await assertSucceeds(put(day({ label: `假日 ${k}（虛構）` })));
    }
    // 學期設定累積多個學期仍可修改（每次只檢查變動的一項）
    for (const [id, s, e] of [['116-1', '2027-08-30', '2028-01-21'], ['116-2', '2028-02-11', '2028-07-01'], ['117-1', '2028-08-30', '2029-01-21']]) {
      await assertSucceeds(put(term({ termId: id, startDate: s, endDateExclusive: e, label: id })));
    }
  });
});
