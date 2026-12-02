// PR #12 第 1 輪審查：REV-033（非同步準備跨帳號）、REV-040（統一的送出限制）——工作階段層的反例。
// 先在 fd3774f 上失敗（startOperation／startSequence 不核對來源工作階段），修正後通過。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Phase } from '../../web/src/app/session.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import * as C from '../../web/src/data/commands.js';
import { planSlotEdits } from '../../web/src/data/timetable.js';
import { A, B, harness, until } from './support/session-harness.js';

const actorOf = (u) => ({ uid: u.uid, email: u.email });
const wsOf = (u) => `ws_${u.uid}`;
const dayCmd = (u, label = 'A 的草稿') => C.calendarDaySet({ actor: actorOf(u), workspaceId: wsOf(u), date: '2027-01-05', type: 'holiday', label, expectedVersion: 0 });
const slotSteps = (u) => planSlotEdits({ actor: actorOf(u), workspaceId: wsOf(u), termId: '115-1', edits: [{ slotKey: '1-1', classId: 'C1', subject: '國文', expectedVersion: 0 }] });
/** 修正前沒有 origin()：以「A 的工作階段」的描述代替，讓測試在舊程式上以行為（有 I/O）失敗，而不是以 TypeError 失敗 */
const originOf = (h, u) => h.session.origin?.() ?? { uid: u.uid, email: u.email, workspaceId: wsOf(u), epoch: -1 };

async function readyAs(h, u) {
  h.emit(u);
  await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user?.uid === u.uid);
}

describe('REV-033：來源工作階段', () => {
  it('A 準備的命令在換成 B 之後送出：被擋下，沒有任何 I/O，也沒有操作', async () => {
    const h = harness();
    await readyAs(h, A);
    const o = originOf(h, A);
    const cmd = dayCmd(A);
    await readyAs(h, B);
    const r = h.session.startOperation('calendarDay.set', '日曆', cmd, { origin: o });
    assert.equal(r.entry, undefined);
    assert.equal(r.blocked, 'stale');
    assert.deepEqual(h.io(), []);
    assert.equal(h.session.getState().operations.length, 0);
  });

  it('A 的表單在換成 B 之後才組命令（actor＝B）：來源仍是 A → 被擋下', async () => {
    const h = harness();
    await readyAs(h, A);
    const o = originOf(h, A);
    await readyAs(h, B);
    const r = h.session.startOperation('calendarDay.set', '日曆', dayCmd(B, 'A 的草稿'), { origin: o });
    assert.equal(r.blocked, 'stale');
    assert.deepEqual(h.io(), []);
  });

  it('同一個帳號重新登入（新的工作階段）：重新登入前準備的命令也被擋下', async () => {
    const h = harness();
    await readyAs(h, A);
    const o = originOf(h, A);
    h.emit(null);
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT);
    await readyAs(h, A);
    assert.equal(h.session.startOperation('calendarDay.set', '日曆', dayCmd(A), { origin: o }).blocked, 'stale');
    assert.deepEqual(h.io(), []);
  });

  it('序列：來源失效時不建立、不送出', async () => {
    const h = harness();
    await readyAs(h, A);
    const o = originOf(h, A);
    const steps = slotSteps(A);
    await readyAs(h, B);
    assert.equal(h.session.startSequence('timetable', '課表', steps, { origin: o }).blocked, 'stale');
    assert.deepEqual(h.io(), []);
    assert.equal(h.session.getState().operations.length, 0);
  });

  it('命令的操作者或空間與來源不同：被擋下（不送出別人的命令）', async () => {
    const h = harness();
    await readyAs(h, B);
    const o = originOf(h, B);
    assert.equal(h.session.startOperation('calendarDay.set', '日曆', dayCmd(A), { origin: o }).blocked, 'invalid');
    assert.equal(h.session.startSequence('timetable', '課表', slotSteps(A), { origin: o }).blocked, 'invalid');
    assert.deepEqual(h.io(), []);
  });

  it('沒有來源：一律擋下（頁面的每個入口都必須帶來源）', async () => {
    const h = harness();
    await readyAs(h, A);
    assert.equal(h.session.startOperation('calendarDay.set', '日曆', dayCmd(A)).blocked, 'no-origin');
    assert.deepEqual(h.io(), []);
  });

  it('來源有效：正常送出', async () => {
    const h = harness();
    await readyAs(h, A);
    const { entry } = h.session.startOperation('calendarDay.set', '日曆', dayCmd(A), { origin: originOf(h, A) });
    assert.ok(entry);
    await until(() => entry.op.getState().status === SubmitStatus.COMPLETED);
  });
});

describe('REV-040：送出限制', () => {
  it('離線時不開始新的送出', async () => {
    const h = harness();
    await readyAs(h, A);
    h.session.setOnline(false);
    assert.equal(h.session.startOperation('calendarDay.set', '日曆', dayCmd(A), { origin: originOf(h, A) }).blocked, 'offline');
    assert.deepEqual(h.io(), []);
  });

  it('登出中不開始新的送出', async () => {
    const h = harness({ plan: { 'calendarDay.set': [{ status: SubmitStatus.UNKNOWN, code: 'unavailable' }] } });
    await readyAs(h, A);
    const o = originOf(h, A);
    const { entry } = h.session.startOperation('calendarDay.set', '日曆', dayCmd(A), { origin: o });
    await until(() => entry.op.getState().status === SubmitStatus.UNKNOWN);
    let release;
    const p = h.session.logout({ confirm: () => new Promise((r) => { release = r; }) });
    await until(() => h.session.getState().loggingOut);
    await entry.op.query(); // 已結束，不佔位
    assert.equal(h.session.startOperation('calendarDay.set', '日曆', dayCmd(A), { origin: o }).blocked, 'not-ready');
    release(false);
    await p;
  });
});

describe('REV-034：草稿沿用的判斷（ui/drafts.js）', async () => {
  const { draftDecision, samePageIdentity } = await import('../../web/src/ui/drafts.js');
  const f = (target, version, form = 'change-form') => ({ form, target, version });
  it('同一目標、同一版本：沿用', () => assert.equal(draftDecision(f('2026-12-07', '3'), f('2026-12-07', '3')), 'restore'));
  it('資料讀完之前填的草稿（pending）：沿用', () => assert.equal(draftDecision(f('2026-12', 'pending', 'day-form'), f('2026-12', 'a:1', 'day-form')), 'restore'));
  it('同一目標、版本改變：不沿用並告知（不讓舊草稿搭配新版本送出）', () => assert.equal(draftDecision(f('W/C1', '3', 'class-settings-form'), f('W/C1', '4', 'class-settings-form')), 'drop'));
  it('不同日期、班級、學期、月份：不沿用', () => {
    assert.equal(draftDecision(f('2026-12-07', '0'), f('2026-12-08', '0')), 'none');
    assert.equal(draftDecision(f('W/C1', '1', 'class-settings-form'), f('W/C2', '1', 'class-settings-form')), 'none');
    assert.equal(draftDecision(f('115-1', '0', 'timetable-form'), f('115-2', '0', 'timetable-form')), 'none');
  });
  it('不同表單或沒有標示目標：不沿用', () => {
    assert.equal(draftDecision(f('x', '0', 'a'), f('x', '0', 'b')), 'none');
    assert.equal(draftDecision(f(undefined, '0'), f(undefined, '0')), 'none');
  });
  it('頁面身分：完整比對（路由含冒號也不會被截斷）', () => {
    const id = (r) => `changes|3|ws_a|${JSON.stringify(r)}`;
    assert.equal(samePageIdentity(id({ name: 'changes', date: '2026-12-07' }), id({ name: 'changes', date: '2026-12-08' })), false);
    assert.equal(samePageIdentity(id({ name: 'changes', date: '2026-12-07' }), id({ name: 'changes', date: '2026-12-07' })), true);
    assert.equal(samePageIdentity(null, id({})), false);
    assert.equal(samePageIdentity('changes|3|ws_a|{}', 'changes|4|ws_a|{}'), false); // 不同工作階段
  });
});
