// 節次設定（settings/schedule）、教師課表（timetables）、臨時調課（timetableChanges）：D-27、D-35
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
const slot = (classId = 'CLASS-701-M', subject = '國文') => ({ classId, subject });
const change = (o = {}) => ({ period: 2, action: 'replace', classId: 'CLASS-803-M', subject: '英語', note: '', ...o });

describe('讀取：只有空間主人', () => {
  it('允許：主人讀節次設定、課表、調課', async () => {
    await commit(me(), (await cmd.timetableChangeUpdate(env, USERS.multi, { w: MULTI, date: '2026-12-01', changes: [change()] })).writes);
    await assertSucceeds(getDoc(doc(me(), `workspaces/${MULTI}/settings/schedule`)));
    await assertSucceeds(getDocs(collection(me(), `workspaces/${MULTI}/timetables`)));
    await assertSucceeds(getDocs(collection(me(), `workspaces/${MULTI}/timetableChanges`)));
  });

  it('拒絕：其他老師、平台管理者讀；列出 settings', async () => {
    for (const u of [USERS.sc01, USERS.nobody, USERS.admin]) {
      await assertFails(getDoc(doc(dbAs(env, u), `workspaces/${MULTI}/settings/schedule`)));
      await assertFails(getDoc(doc(dbAs(env, u), `workspaces/${MULTI}/timetables/115-1`)));
      await assertFails(getDocs(collection(dbAs(env, u), `workspaces/${MULTI}/timetableChanges`)));
    }
    await assertFails(getDocs(collection(me(), `workspaces/${MULTI}/settings`)));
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

describe('timetable.update', () => {
  it('允許：整學期課表全部 70 格（7 天 × 10 節）都填滿（運算式上限）', async () => {
    const slots = {};
    for (let d = 1; d <= 7; d++) for (let p = 1; p <= 10; p++) slots[`${d}-${p}`] = slot(p % 2 ? 'CLASS-701-M' : 'CLASS-803-M', '科目名稱很長的課程名稱');
    await assertSucceeds(commit(me(), (await cmd.timetableUpdate(env, USERS.multi, { w: MULTI, termId: '115-2', slots })).writes));
  });

  it('拒絕：寫入別人的空間', async () => {
    await assertFails(commit(dbAs(env, USERS.sc01), (await cmd.timetableUpdate(env, USERS.sc01, { w: MULTI, termId: '115-2', slots: {} })).writes));
  });

  it('拒絕：格子鍵不合法（星期 8、節次 11、格式錯誤）', async () => {
    for (const k of ['8-1', '1-11', '1-0', 'mon-1', '1_1']) {
      await assertFails(commit(me(), (await cmd.timetableUpdate(env, USERS.multi, { w: MULTI, termId: '115-2', slots: { [k]: slot() } })).writes));
    }
  });

  it('已知限制：Rules 不檢查格子內容（由網頁端檢查，只影響主人自己的資料）', async () => {
    // 逐格檢查會超過每份文件 1000 個運算式的上限；這裡記錄 Rules 目前接受的內容，避免誤以為有檢查。
    await assertSucceeds(commit(me(), (await cmd.timetableUpdate(env, USERS.multi, { w: MULTI, termId: '115-2', slots: { '1-1': { classId: 'CLASS-701-M' } } })).writes));
  });

  it('拒絕：課表不是 map、多欄位', async () => {
    const { writes } = await cmd.timetableUpdate(env, USERS.multi, { w: MULTI, termId: '115-2', slots: [] });
    await assertFails(commit(me(), writes));
    const w2 = (await cmd.timetableUpdate(env, USERS.multi, { w: MULTI, termId: '115-2', slots: {} })).writes;
    const T = /\/timetables\/115-2$/;
    const w3 = tamper.patch(w2, T, (x) => ({ ...x, room: 'A' }));
    await assertFails(commit(me(), tamper.patch(w3, REVISION, (x) => ({ ...x, after: w3.find((y) => T.test(y.path)).data }))));
  });

  it('拒絕：學期格式錯誤、文件 termId 與路徑不符', async () => {
    await assertFails(commit(me(), (await cmd.timetableUpdate(env, USERS.multi, { w: MULTI, termId: '2026', slots: {} })).writes));
    const { writes } = await cmd.timetableUpdate(env, USERS.multi, { w: MULTI, termId: '115-2', slots: {} });
    const T = /\/timetables\/115-2$/;
    const w2 = tamper.patch(writes, T, (x) => ({ ...x, termId: '115-1' }));
    await assertFails(commit(me(), tamper.patch(w2, REVISION, (x) => ({ ...x, after: w2.find((y) => T.test(y.path)).data }))));
  });

  it('修改時修訂記錄前後的課表', async () => {
    const slots = { ...(await readRaw(env, `workspaces/${MULTI}/timetables/115-1`)).slots, '2-3': slot() };
    const { writes } = await cmd.timetableUpdate(env, USERS.multi, { w: MULTI, termId: '115-1', slots });
    await assertFails(commit(me(), tamper.drop(writes, REVISION)));
    await assertSucceeds(commit(me(), writes));
    const rev = await readRaw(env, `workspaces/${MULTI}/timetables/115-1/revisions/2`);
    assert.equal(rev.before.slots['2-3'], undefined);
    assert.deepEqual(rev.after.slots['2-3'], slot());
  });
});

describe('timetableChange.update', () => {
  const put = async (changes, date = '2026-12-01', u = USERS.multi, w = MULTI) =>
    commit(dbAs(env, u), (await cmd.timetableChangeUpdate(env, u, { w, date, changes })).writes);

  it('允許：10 筆調課（上限，每節至多一筆）；取消時 classId／subject 為 null', async () => {
    await assertSucceeds(put(Array.from({ length: 10 }, (_, i) => change({ period: i + 1 }))));
    await assertSucceeds(put([change({ action: 'cancel', classId: null, subject: null })], '2026-12-02'));
  });

  it('拒絕：寫入別人的空間', async () => {
    await assertFails(put([change()], '2026-12-01', USERS.sc01, MULTI));
  });

  it('拒絕：超過 10 筆、節次超出範圍或不是整數、動作不在清單、多欄位、少欄位、不是 map', async () => {
    for (const changes of [
      Array.from({ length: 11 }, (_, i) => change({ period: (i % 10) + 1 })),
      [change({ period: 0 })],
      [change({ period: 11 })],
      [change({ period: '2' })],
      [change({ action: 'swap' })],
      [change({ room: 'A' })],
      [(({ note, ...rest }) => rest)(change())],
      [change(), 'not-a-map'],
      'not-a-list',
    ]) {
      await assertFails(put(changes));
    }
  });

  it('已知限制：Rules 不檢查 classId／subject／note 的內容（由網頁端檢查）', async () => {
    await assertSucceeds(put([change({ action: 'cancel' })], '2026-12-03'));
  });

  it('允許：各月最後一天與 2 月 29 日（閏年由網頁端檢查）', async () => {
    for (const date of ['2026-01-31', '2026-04-30', '2028-02-29', '2026-12-31']) await assertSucceeds(put([], date));
  });

  it('拒絕：日期格式錯誤、不存在的日期、文件 date 與路徑不符', async () => {
    for (const date of ['2026-13-01', '2026-1-1', '20261201', '2026-12-32', '2026-02-30', '2026-02-31', '2026-04-31', '2026-11-31']) {
      await assertFails(put([change()], date));
    }
    const { writes } = await cmd.timetableChangeUpdate(env, USERS.multi, { w: MULTI, date: '2026-12-01', changes: [] });
    const T = /\/timetableChanges\/2026-12-01$/;
    const w2 = tamper.patch(writes, T, (x) => ({ ...x, date: '2026-12-02' }));
    await assertFails(commit(me(), tamper.patch(w2, REVISION, (x) => ({ ...x, after: w2.find((y) => T.test(y.path)).data }))));
  });

  it('拒絕：刪除課表或調課', async () => {
    const { deleteDoc } = await import('firebase/firestore');
    await put([change()]);
    await assertFails(deleteDoc(doc(me(), `workspaces/${MULTI}/timetables/115-1`)));
    await assertFails(deleteDoc(doc(me(), `workspaces/${MULTI}/timetableChanges/2026-12-01`)));
    await assertFails(deleteDoc(doc(me(), `workspaces/${MULTI}/settings/schedule`)));
  });
});
