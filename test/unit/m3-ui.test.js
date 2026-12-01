// M3 畫面的純函式：P4 送出結果（SPEC §4.3、DESIGN §4）、路由、登入失敗的說明。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { QUOTA_MESSAGE, resultModel } from '../../web/src/ui/result-model.js';
import { parseRoute, classHref } from '../../web/src/ui/app.js';
import { signInErrorMessage } from '../../web/src/app/auth-messages.js';
import { SubmitStatus } from '../../web/src/data/errors.js';

const OP = '11111111-1111-4111-8111-111111111111';
const st = (status, extra = {}) => ({ phase: 'ready', status, quota: false, receipt: null, ...extra });
const m = (s, o = {}) => resultModel(s, { label: '建立個人空間', operationId: OP, ...o });
const ids = (x) => x.actions.map((a) => a.id);
// 標籤與標題不得寫成「完成」「未修改」（說明文字依 DESIGN 原文「修改可能已完成，也可能沒有」）
const text = (x) => [x.badge, x.title].join('\n');

describe('P4 送出結果（DESIGN §4 表格）', () => {
  it('送出中：沒有動作', () => {
    const x = m({ phase: 'sending', status: null });
    assert.equal(x.badge, '… 送出中');
    assert.deepEqual(x.actions, []);
  });

  it('已完成：版本、收據、重新讀取的實際結果', () => {
    const x = m(st(SubmitStatus.COMPLETED, { receipt: { currentVersion: 1 } }), { reread: 'ok' });
    assert.equal(x.badge, '✓ 完成');
    assert.equal(x.title, '建立個人空間已完成（版本 1）');
    assert.match(x.small, /收據/);
    assert.match(x.body[0], /已重新讀取最新內容/);
    // REV-032：重新讀取的對象寫清楚（建立個人空間＝帳號資料）
    assert.match(m(st(SubmitStatus.COMPLETED), { reread: 'ok', rereadWhat: '帳號資料' }).body[0], /已重新讀取帳號資料/);
    assert.match(m(st(SubmitStatus.COMPLETED), { reread: 'failed', rereadWhat: '帳號資料' }).body[0], /無法重新讀取帳號資料/);
    assert.match(m(st(SubmitStatus.COMPLETED), { reread: 'failed' }).body[0], /無法重新讀取/);
    assert.deepEqual(ids(x), ['close']);
  });

  it('衝突：重新讀取；沒有寫入', () => {
    const x = m(st(SubmitStatus.CONFLICT));
    assert.equal(x.badge, '! 衝突');
    assert.match(x.body[0], /沒有寫入/);
    assert.deepEqual(ids(x), ['reread']);
  });

  it('結果尚未確認：查詢結果、重新送出同一操作；不得出現「完成」「未修改」、不與已完成同樣式', () => {
    const x = m(st(SubmitStatus.UNKNOWN));
    assert.equal(x.badge, '? 尚未確認');
    assert.deepEqual(ids(x), ['query', 'resend']);
    assert.match(x.small, /操作編號/);
    assert.ok(!/完成|未修改/.test(text(x)), text(x));
    assert.notEqual(x.tone, m(st(SubmitStatus.COMPLETED)).tone);
  });

  it('尚未確認且無法存取：只有重新登入', () => {
    const x = m(st(SubmitStatus.UNKNOWN_FORBIDDEN));
    assert.equal(x.title, '先前的送出結果尚未確認，目前無法存取');
    assert.deepEqual(ids(x), ['reauth']);
    assert.ok(!/完成|未修改/.test(text(x)));
  });

  it('尚未確認且無法存取、同一個帳號重新登入後恢復：可以查詢結果（SPEC §4.3 第 6 點）', () => {
    const x = m(st(SubmitStatus.UNKNOWN_FORBIDDEN), { restored: true });
    assert.deepEqual(ids(x), ['query', 'reauth']);
    assert.ok(!/完成|未修改/.test(text(x)));
  });

  it('未獲允許：沒有修改資料；關閉', () => {
    const x = m(st(SubmitStatus.FORBIDDEN));
    assert.equal(x.badge, '× 無法存取');
    assert.match(x.body[0], /未獲允許，沒有修改資料/);
    assert.deepEqual(ids(x), ['close']);
  });

  it('MISMATCH：顯示錯誤，不提供重試', () => {
    assert.deepEqual(ids(m(st(SubmitStatus.MISMATCH))), []);
  });

  it('額度用完（E3）：結果尚未確認並說明額度，不顯示成功', () => {
    const x = m(st(SubmitStatus.UNKNOWN, { quota: true }));
    assert.equal(x.body[0], QUOTA_MESSAGE);
    assert.equal(QUOTA_MESSAGE, '今日免費用量已用完，請於台灣時間下午 4 點後再試');
    assert.notEqual(x.tone, 'done');
  });

  it('離線（E2）：送出類動作停用', () => {
    const x = m(st(SubmitStatus.UNKNOWN), { offline: true });
    assert.ok(x.actions.every((a) => a.disabled));
    assert.ok(m(st(SubmitStatus.CONFLICT), { offline: true }).actions.every((a) => a.disabled));
  });
});

describe('路由', () => {
  it('首頁、班級；不合法的 ID 走班級頁並標示 invalid（顯示無法存取）', () => {
    assert.deepEqual(parseRoute(''), { name: 'home' });
    assert.deepEqual(parseRoute('#/whatever'), { name: 'home' });
    assert.deepEqual(parseRoute('#/classes/WS-SC01/CLASS-606-SC01'), { name: 'class', workspaceId: 'WS-SC01', classId: 'CLASS-606-SC01', valid: true });
    assert.equal(parseRoute('#/classes/WS-SC01/a%2Fb').valid, false);
    assert.equal(parseRoute('#/classes/WS-SC01/%E0%A4%A').valid, false);
    assert.equal(classHref('ws_a', 'C 1'), '#/classes/ws_a/C%201');
  });
});

describe('登入失敗的說明（A1）', () => {
  it('取消、彈窗被擋、網路錯誤各有說明；未知錯誤帶錯誤碼', () => {
    assert.equal(signInErrorMessage('auth/popup-closed-by-user').title, '已取消登入');
    assert.match(signInErrorMessage('auth/popup-blocked').detail, /允許/);
    assert.equal(signInErrorMessage('auth/network-request-failed').title, '無法連線');
    assert.match(signInErrorMessage('auth/xyz').detail, /auth\/xyz/);
  });
});
