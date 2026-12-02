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

describe('REV-036：序列的結果（ui/sequence-card.js sequenceModel）', async () => {
  const { sequenceModel } = await import('../../web/src/ui/sequence-card.js');
  const { sequenceStatus } = await import('../../web/src/app/session.js');
  const OP = (n) => `0000000${n}-0000-4000-8000-000000000000`;
  const step = (key, status, extra = {}) => ({ key, status, command: { operationId: OP(key.slice(-1)) }, result: null, meta: null, ...extra });
  const state = (steps, phase = 'ready') => {
    const snap = {
      steps, total: steps.length, completed: steps.filter((x) => x.status === 'completed').length,
      pending: steps.filter((x) => x.status === 'pending').length, notSent: steps.filter((x) => x.status === 'not_sent').length,
      unresolved: steps.filter((x) => ['unknown', 'unknown_forbidden'].includes(x.status)).length,
      failed: steps.filter((x) => ['conflict', 'forbidden', 'mismatch', 'error'].includes(x.status)).length,
    };
    return { phase, status: sequenceStatus(snap), quota: false, snapshot: snap };
  };
  const ids = (m) => m.actions.map(([id]) => id);

  it('尚未確認且目前無法存取：只有「重新登入」，不顯示成功', () => {
    const m = sequenceModel(state([step('1-1', 'completed'), step('1-2', 'unknown_forbidden')]), { label: '課表' });
    assert.deepEqual(ids(m), ['reauth']);
    assert.equal(m.status, SubmitStatus.UNKNOWN_FORBIDDEN);
    assert.notEqual(m.badge, '✓ 完成');
  });

  it('同一個帳號重新登入恢復後：查詢並續傳（以原操作編號），仍可重新登入；不提供重送', () => {
    const m = sequenceModel(state([step('1-1', 'completed'), step('1-2', 'unknown_forbidden')]), { label: '課表', restored: true });
    assert.deepEqual(ids(m), ['resume', 'reauth']);
    assert.match(m.steps[1].small, new RegExp(OP(2)));
  });

  it('不一致、錯誤、衝突分開說明；不一致時沒有關閉與重試', () => {
    const m = sequenceModel(state([step('1-1', 'mismatch'), step('1-2', 'error'), step('1-3', 'conflict')]), { label: '課表' });
    assert.match(m.steps[0].text, /不一致/);
    assert.match(m.steps[1].text, /無法送出/);
    assert.match(m.steps[2].text, /衝突/);
    assert.ok(!ids(m).includes('close') && !ids(m).includes('resume') && !ids(m).includes('resend-unconfirmed'));
    assert.ok(ids(m).includes('reread'));
  });

  it('已完成的步驟：版本與收據；寫入結果與重新讀取分開', () => {
    const m = sequenceModel(state([step('1-1', 'completed', { result: { receipt: { currentVersion: 3 } } })]), { label: '課表', reread: 'failed' });
    assert.match(m.steps[0].text, /（版本 3）/);
    assert.match(m.steps[0].small, /^收據：/);
    assert.match(m.rereadText, /無法重新讀取/);
    assert.equal(m.badge, '✓ 完成');
    assert.deepEqual(ids(m), ['close']);
  });

  it('送出中：沒有動作', () => {
    assert.deepEqual(ids(sequenceModel(state([step('1-1', 'pending')], 'sending'), { label: '課表' })), []);
  });
});
