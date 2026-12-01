// 節次設定（settings/schedule）、教師課表（timetables/{termId}/slots/{格}）、臨時調課（timetableChanges/{date}/periods/{節}）：
// D-27、D-35；REV-003 負責人決定每格／每筆一份文件
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import * as cmd from './commands.js';
import { REVISION, USERS, assertFails, assertSucceeds, commit, dbAs, loadSeed, readRaw, setupEnv, tamper } from './helpers.js';

const MULTI = 'ws_seed-teacher-multi';
let env;

before(async () => { env = await setupEnv('schedule'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const me = () => dbAs(env, USERS.multi);
const week = (count = 7, am = 4) => Object.fromEntries(['1', '2', '3', '4', '5'].map((d) => [d, { count, amLastPeriod: am }]));
const setSlot = (o = {}, u = USERS.multi) =>
  cmd.timetableSlotSet(env, u, { w: MULTI, termId: '115-2', slotKey: '1-1', classId: 'CLASS-701-M', subject: '國文', ...o });
const setChange = (o = {}, u = USERS.multi) =>
  cmd.timetableChangeSet(env, u, { w: MULTI, date: '2026-12-01', period: 2, action: 'replace', classId: 'CLASS-803-M', subject: '英語', ...o });
const put = async (builder, u = USERS.multi) => commit(dbAs(env, u), (await builder).writes);
const T = /\/slots\/[^/]+$/;
const C = /\/periods\/[^/]+$/;
// 改目標時，修訂的 after 一起改，確定被拒絕的原因是目標本身
function patchTarget(writes, re, fn) {
  const w2 = tamper.patch(writes, re, fn);
  const target = w2.find((x) => re.test(x.path));
  return tamper.patch(w2, REVISION, (x) => ({ ...x, after: target.data }));
}

describe('讀取：只有空間主人', () => {
  it('允許：主人讀節次設定、課表、調課', async () => {
    await put(setChange());
    await assertSucceeds(getDoc(doc(me(), `workspaces/${MULTI}/settings/schedule`)));
    const slots = await assertSucceeds(getDocs(collection(me(), `workspaces/${MULTI}/timetables/115-1/slots`)));
    assert.equal(slots.size, 6);
    const day = await assertSucceeds(getDocs(collection(me(), `workspaces/${MULTI}/timetableChanges/2026-12-01/periods`)));
    assert.equal(day.size, 1);
  });

  it('拒絕：其他老師、平台管理者讀；列出 settings', async () => {
    for (const u of [USERS.sc01, USERS.nobody, USERS.admin]) {
      await assertFails(getDoc(doc(dbAs(env, u), `workspaces/${MULTI}/settings/schedule`)));
      await assertFails(getDoc(doc(dbAs(env, u), `workspaces/${MULTI}/timetables/115-1/slots/1-1`)));
      await assertFails(getDocs(collection(dbAs(env, u), `workspaces/${MULTI}/timetables/115-1/slots`)));
      await assertFails(getDocs(collection(dbAs(env, u), `workspaces/${MULTI}/timetableChanges/2026-12-01/periods`)));
    }
    await assertFails(getDocs(collection(me(), `workspaces/${MULTI}/settings`)));
    // 舊模型的整份課表／整天調課文件已不存在，路徑一律拒絕
    await assertFails(getDoc(doc(me(), `workspaces/${MULTI}/timetables/115-1`)));
  });
});

describe('schedule.update', () => {
  it('拒絕：寫入別人的空間', async () => {
    await assertFails(commit(dbAs(env, USERS.sc01), (await cmd.scheduleUpdate(env, USERS.sc01, { w: MULTI, periodsByWeekday: week() })).writes));
  });

  it('拒絕：節數超出範圍、上午最後一節大於節數、星期鍵不合法、多欄位', async () => {
    const w = 'WS-SC01';
    const db = dbAs(env, USERS.sc01);
    for (const p of [
      { 1: { count: 0, amLastPeriod: 0 } },
      { 1: { count: 11, amLastPeriod: 4 } },
      { 1: { count: 4, amLastPeriod: 5 } },
      { 1: { count: 4.5, amLastPeriod: 2 } },
      { 8: { count: 4, amLastPeriod: 2 } },
      { mon: { count: 4, amLastPeriod: 2 } },
      { 1: { count: 4, amLastPeriod: 2, room: 'A' } },
      { 1: 7 },
    ]) {
      await assertFails(commit(db, (await cmd.scheduleUpdate(env, USERS.sc01, { w, periodsByWeekday: p })).writes));
    }
  });

  it('拒絕：批改時間格式錯誤', async () => {
    for (const reviewTime of ['12', '24:00', '9:00', '12:60', 1200]) {
      await assertFails(commit(dbAs(env, USERS.sc01), (await cmd.scheduleUpdate(env, USERS.sc01, { w: 'WS-SC01', periodsByWeekday: week(), reviewTime })).writes));
    }
  });

  it('拒絕：文件 ID 不是 schedule；直接寫入', async () => {
    const { writes } = await cmd.scheduleUpdate(env, USERS.sc01, { w: 'WS-SC01', periodsByWeekday: week() });
    const moved = writes.map((x) => ({ ...x, path: x.path.replace('settings/schedule', 'settings/other') }));
    await assertFails(commit(dbAs(env, USERS.sc01), moved));
    await assertFails(setDoc(doc(me(), `workspaces/${MULTI}/settings/schedule`), { periodsByWeekday: week(), reviewTime: '12:00', version: 2 }));
  });

  it('拒絕：過期版本（另一個分頁已修改）', async () => {
    const stale = await cmd.scheduleUpdate(env, USERS.multi, { w: MULTI, periodsByWeekday: week(6) });
    await commit(me(), (await cmd.scheduleUpdate(env, USERS.multi, { w: MULTI, periodsByWeekday: week(5) })).writes);
    await assertFails(commit(me(), stale.writes));
  });
});

describe('timetableSlot.set（每格一份文件）', () => {
  it('允許：新增、改班級與科目、移除、再填回', async () => {
    await assertSucceeds(put(setSlot()));
    await assertSucceeds(put(setSlot({ classId: 'CLASS-803-M', subject: '英語' })));
    await assertSucceeds(put(setSlot({ classId: null, subject: null, status: 'removed' })));
    await assertSucceeds(put(setSlot()));
    assert.equal((await readRaw(env, `workspaces/${MULTI}/timetables/115-2/slots/1-1`)).version, 4);
  });

  it('允許：7 天 × 10 節的最後一格、seed 課表的修改', async () => {
    await assertSucceeds(put(setSlot({ slotKey: '7-10' })));
    await assertSucceeds(put(setSlot({ termId: '115-1', slotKey: '1-3', subject: '英語會話', classId: 'CLASS-803-M' })));
  });

  it('拒絕：寫入別人的空間；放別人的班；放不存在或已封存的班', async () => {
    await assertFails(put(setSlot({}, USERS.sc01), USERS.sc01));
    await assertFails(put(setSlot({ classId: 'CLASS-606-SC01' })));
    await assertFails(put(setSlot({ classId: 'NO-SUCH-CLASS' })));
    await commit(me(), (await cmd.classArchive(env, USERS.multi, { w: MULTI, c: 'CLASS-803-M' })).writes);
    await assertFails(put(setSlot({ classId: 'CLASS-803-M' })));
  });

  it('拒絕：格子鍵不合法（星期 8、節次 11、節次 0、格式錯誤）', async () => {
    for (const slotKey of ['8-1', '1-11', '1-0', 'mon-1', '1_1']) await assertFails(put(setSlot({ slotKey })));
  });

  it('拒絕：缺科目、科目空白或過長、classId 格式錯誤、移除時仍有班級', async () => {
    for (const o of [
      { subject: null },
      { subject: '  ' },
      { subject: 'x'.repeat(31) },
      { classId: 'bad/id' },
      { status: 'removed' },
      { status: 'archived' },
    ]) {
      await assertFails(put(setSlot(o)));
    }
  });

  it('拒絕：學期格式錯誤；文件 termId／slotKey 與路徑不符；多欄位', async () => {
    await assertFails(put(setSlot({ termId: '2026' })));
    const { writes } = await setSlot();
    await assertFails(commit(me(), patchTarget(writes, T, (x) => ({ ...x, termId: '115-1' }))));
    await assertFails(commit(me(), patchTarget(writes, T, (x) => ({ ...x, slotKey: '1-2' }))));
    await assertFails(commit(me(), patchTarget(writes, T, (x) => ({ ...x, room: '301' }))));
  });

  it('拒絕：過期版本；刪除', async () => {
    const stale = await setSlot({ termId: '115-1', slotKey: '1-3', classId: 'CLASS-803-M', subject: 'A' });
    await put(setSlot({ termId: '115-1', slotKey: '1-3', classId: 'CLASS-803-M', subject: 'B' }));
    await assertFails(commit(me(), stale.writes));
    const { deleteDoc } = await import('firebase/firestore');
    await assertFails(deleteDoc(doc(me(), `workspaces/${MULTI}/timetables/115-1/slots/1-3`)));
  });

  it('修訂記錄前後的格子', async () => {
    const { writes } = await setSlot({ termId: '115-1', slotKey: '1-3', classId: 'CLASS-701-M', subject: '國文' });
    await assertFails(commit(me(), tamper.drop(writes, REVISION)));
    await assertSucceeds(commit(me(), writes));
    const rev = await readRaw(env, `workspaces/${MULTI}/timetables/115-1/slots/1-3/revisions/2`);
    assert.equal(rev.before.classId, 'CLASS-803-M');
    assert.equal(rev.after.classId, 'CLASS-701-M');
  });
});

describe('timetableChange.set（每節一份文件）', () => {
  it('允許：換班、取消、加課、撤回、再設定；同一天 10 節都有調課', async () => {
    await assertSucceeds(put(setChange({ note: '與王老師對調' })));
    await assertSucceeds(put(setChange({ action: 'cancel', classId: null, subject: null })));
    await assertSucceeds(put(setChange({ action: null, classId: null, subject: null, status: 'removed' })));
    await assertSucceeds(put(setChange({ action: 'add' })));
    for (let p = 1; p <= 10; p++) if (p !== 2) await assertSucceeds(put(setChange({ period: p })));
    const day = await getDocs(collection(me(), `workspaces/${MULTI}/timetableChanges/2026-12-01/periods`));
    assert.equal(day.size, 10);
  });

  it('同一節次只有一份文件（REV-003）：再設定是更新同一份，不會多一筆', async () => {
    await put(setChange());
    await put(setChange({ action: 'cancel', classId: null, subject: null }));
    const day = await getDocs(collection(me(), `workspaces/${MULTI}/timetableChanges/2026-12-01/periods`));
    assert.equal(day.size, 1);
    assert.equal(day.docs[0].data().version, 2);
  });

  it('拒絕：寫入別人的空間；別人的班；已封存的班', async () => {
    await assertFails(put(setChange({}, USERS.sc01), USERS.sc01));
    await assertFails(put(setChange({ classId: 'CLASS-606-SC01' })));
    await commit(me(), (await cmd.classArchive(env, USERS.multi, { w: MULTI, c: 'CLASS-803-M' })).writes);
    await assertFails(put(setChange()));
  });

  it('拒絕：節次 0／11／非整數、動作不在清單、取消卻有班級、加課沒有班級、撤回卻有內容、備註過長', async () => {
    for (const o of [
      { period: 0 },
      { period: 11 },
      { action: 'swap' },
      { action: 'cancel' },
      { action: 'add', classId: null, subject: null },
      { subject: '  ' },
      { status: 'removed' },
      { status: 'removed', action: null },
      { note: 'x'.repeat(101) },
      { note: null },
    ]) {
      await assertFails(put(setChange(o)));
    }
  });

  it('拒絕：文件 period 與路徑不符、period 是字串', async () => {
    const { writes } = await setChange();
    await assertFails(commit(me(), patchTarget(writes, C, (x) => ({ ...x, period: 3 }))));
    await assertFails(commit(me(), patchTarget(writes, C, (x) => ({ ...x, period: '2' }))));
  });

  it('允許：各月最後一天與 2 月 29 日（閏年由網頁端檢查）', async () => {
    for (const date of ['2026-01-31', '2026-04-30', '2028-02-29', '2026-12-31']) await assertSucceeds(put(setChange({ date })));
  });

  it('拒絕：日期格式錯誤、不存在的日期、文件 date 與路徑不符', async () => {
    for (const date of ['2026-13-01', '2026-1-1', '20261201', '2026-12-32', '2026-02-30', '2026-02-31', '2026-04-31', '2026-11-31']) {
      await assertFails(put(setChange({ date })));
    }
    const { writes } = await setChange();
    await assertFails(commit(me(), patchTarget(writes, C, (x) => ({ ...x, date: '2026-12-02' }))));
  });

  it('拒絕：刪除調課', async () => {
    const { deleteDoc } = await import('firebase/firestore');
    await put(setChange());
    await assertFails(deleteDoc(doc(me(), `workspaces/${MULTI}/timetableChanges/2026-12-01/periods/2`)));
  });
});
