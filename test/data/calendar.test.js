// D-42 的兩種新命令經資料層送出（M4）：完成、重送確認、版本衝突、同一 operationId 不同輸入、回應遺失後查詢收據。
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../web/src/data/commands.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { queryReceipt, submitCommand } from '../../web/src/data/submit.js';
import { loseResponse } from '../../web/src/data/testing/faults.js';
import { USERS, dbAs, loadSeed, readRaw, setupEnv } from '../rules/helpers.js';

const W = 'ws_seed-teacher-multi';
let env;
before(async () => { env = await setupEnv('data-calendar'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => {
  for (let i = 0; ; i++) {
    try { await env.clearFirestore(); break; } catch (e) { if (i >= 4) throw e; await new Promise((r) => setTimeout(r, 200)); }
  }
  await loadSeed(env);
});

const me = () => dbAs(env, USERS.multi);
const term = (o = {}) => C.termSet({ actor: USERS.multi, workspaceId: W, termId: '115-2', startDate: '2027-02-11', endDateExclusive: '2027-07-01', label: '115 下學期', expectedVersion: 0, ...o });
const day = (o = {}) => C.calendarDaySet({ actor: USERS.multi, workspaceId: W, date: '2027-02-28', type: 'holiday', label: '和平紀念日（虛構）', expectedVersion: 0, ...o });

describe('term.set', () => {
  it('建立、第二個學期、撤回；重送同一操作＝已完成、不重複修改', async () => {
    const a = term();
    assert.equal((await submitCommand(me(), a)).status, SubmitStatus.COMPLETED);
    const again = await submitCommand(me(), a);
    assert.equal(again.status, SubmitStatus.COMPLETED);
    assert.equal(again.replayed, true);
    assert.equal((await submitCommand(me(), term({ termId: '116-1', startDate: '2027-08-30', endDateExclusive: '2028-01-21', label: '116 上', expectedVersion: 1 }))).status, SubmitStatus.COMPLETED);
    assert.equal((await submitCommand(me(), term({ status: 'removed', startDate: null, endDateExclusive: null, label: null, expectedVersion: 2 }))).status, SubmitStatus.COMPLETED);
    const t = await readRaw(env, `workspaces/${W}/settings/terms`);
    assert.equal(t.version, 3);
    assert.equal(t.terms['115-2'].status, 'removed');
    assert.equal(t.terms['116-1'].label, '116 上');
  });

  it('版本衝突：確定未寫入；同一 operationId 不同輸入＝MISMATCH', async () => {
    const a = term();
    await submitCommand(me(), a);
    assert.equal((await submitCommand(me(), term({ label: '過期', expectedVersion: 0 }))).status, SubmitStatus.CONFLICT);
    assert.equal((await submitCommand(me(), term({ label: '不同', operationId: a.operationId }))).status, SubmitStatus.MISMATCH);
    assert.equal((await readRaw(env, `workspaces/${W}/settings/terms`)).terms['115-2'].label, '115 下學期');
  });

  it('回應遺失 → 結果尚未確認 → 查詢收據＝已完成，只有一次修改', async () => {
    const a = term();
    assert.equal((await submitCommand(me(), a, { hooks: loseResponse() })).status, SubmitStatus.UNKNOWN);
    assert.equal((await queryReceipt(me(), a)).status, SubmitStatus.COMPLETED);
    assert.equal((await readRaw(env, `workspaces/${W}/settings/terms`)).version, 1);
  });

  it('Rules 拒絕的學期（超過 200 天）：未獲允許，沒有寫入', async () => {
    const r = await submitCommand(me(), term({ startDate: '2027-01-01', endDateExclusive: '2027-08-01' }));
    assert.equal(r.status, SubmitStatus.FORBIDDEN);
    assert.equal(await readRaw(env, `workspaces/${W}/settings/terms`), null);
  });
});

describe('calendarDay.set', () => {
  it('假日、補課日、撤回；版本衝突；MISMATCH；回應遺失後查詢', async () => {
    const a = day();
    assert.equal((await submitCommand(me(), a)).status, SubmitStatus.COMPLETED);
    assert.equal((await submitCommand(me(), day({ type: 'makeup', makeupWeekday: 3, label: '補課（虛構）', expectedVersion: 1 }))).status, SubmitStatus.COMPLETED);
    assert.equal((await submitCommand(me(), day({ label: '過期', expectedVersion: 1 }))).status, SubmitStatus.CONFLICT);
    assert.equal((await submitCommand(me(), day({ label: '不同', operationId: a.operationId }))).status, SubmitStatus.MISMATCH);
    const rm = day({ status: 'removed', type: null, label: null, expectedVersion: 2 });
    assert.equal((await submitCommand(me(), rm, { hooks: loseResponse() })).status, SubmitStatus.UNKNOWN);
    assert.equal((await queryReceipt(me(), rm)).status, SubmitStatus.COMPLETED);
    const d = await readRaw(env, `workspaces/${W}/calendarDays/2027-02-28`);
    assert.equal(d.status, 'removed');
    assert.equal(d.version, 3);
  });

  it('其他老師寫入別人的空間：未獲允許', async () => {
    const r = await submitCommand(dbAs(env, USERS.sc01), C.calendarDaySet({ actor: USERS.sc01, workspaceId: W, date: '2027-02-28', type: 'holiday', label: 'x', expectedVersion: 0 }));
    assert.equal(r.status, SubmitStatus.FORBIDDEN);
  });
});
