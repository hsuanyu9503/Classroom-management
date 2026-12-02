// PR #12 第 3 輪複驗（REV-036-R3-C1／C2）：重新讀取的目標由凍結的命令推導（ui/reread-targets.js）。
// 行為的反例見 test/e2e/review-pr12-r3.spec.js（在 4a632ad 上失敗）；這裡是純函式的對應規則。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as C from '../../web/src/data/commands.js';
import { rereadStatus, targetsOf, targetsOfAll } from '../../web/src/ui/reread-targets.js';

const actor = { uid: 'uid-a', email: 'a@example.test' };
const w = 'ws_uid-a';
const day = (date) => C.calendarDaySet({ actor, workspaceId: w, date, type: 'holiday', label: '假日', expectedVersion: 0 });
const cache = (o) => new Map(Object.entries(o).map(([k, status]) => [k, { status }]));

describe('targetsOf：命令的實際目標', () => {
  it('日曆單日＝那一天所在的月份（或那一天），與送出時的頁面無關', () => {
    assert.deepEqual(targetsOf(day('2026-12-25')), [{ id: 'calendar:2026-12', keys: [`calendar:${w}:2026-12`, `day:${w}:2026-12-25`], href: '#/settings/2026-12' }]);
  });
  it('課表、調課、學期、節次、班級、白名單、帳號', () => {
    const slot = C.timetableSlotSet({ actor, workspaceId: w, termId: '115-2', slotKey: '1-1', classId: 'C1', subject: '國文', expectedVersion: 0 });
    assert.deepEqual(targetsOf(slot)[0].keys, [`slots:${w}:115-2`]);
    assert.equal(targetsOf(slot)[0].href, '#/timetable/115-2');
    const ch = C.timetableChangeSet({ actor, workspaceId: w, date: '2026-12-08', period: 1, action: 'cancel', expectedVersion: 0 });
    assert.deepEqual(targetsOf(ch)[0].keys, [`changes:${w}:2026-12-08`]);
    assert.deepEqual(targetsOf(C.termSet({ actor, workspaceId: w, termId: '115-1', startDate: '2026-08-30', endDateExclusive: '2027-01-21', label: 'x', expectedVersion: 0 }))[0].keys, [`terms:${w}`]);
    assert.deepEqual(targetsOf(C.classUpdate({ actor, workspaceId: w, classId: 'C1', name: 'n', termId: '115-1', subject: null, expectedVersion: 1 }))[0].keys, [`class:${w}/C1`]);
    assert.deepEqual(targetsOf(C.allowlistRevoke({ actor, adminHome: w, email: 'x@example.test', expectedVersion: 1 }))[0].keys, ['allowlist']);
    assert.deepEqual(targetsOf({ commandType: 'unknown' }), []);
  });
  it('序列：每個月份各一個目標（同一個月份合併）', () => {
    const t = targetsOfAll([day('2026-10-10'), day('2026-10-25'), day('2026-12-25')]);
    assert.deepEqual(t.map((x) => x.id), ['calendar:2026-10', 'calendar:2026-12']);
  });
});

describe('rereadStatus：只有每個實際目標都讀到才是 ok', () => {
  const t12 = targetsOf(day('2026-12-25'));
  it('C2：11 月與 2027-01 的頁面讀取成功不代表 12 月已讀到', () => {
    const r = rereadStatus(t12, cache({ [`calendar:${w}:2026-11`]: 'ok', [`calendar:${w}:2027-01`]: 'ok', [`terms:${w}`]: 'ok' }));
    assert.deepEqual(r, { state: 'elsewhere', pending: 1, total: 1, href: '#/settings/2026-12' });
  });
  it('12 月讀取中、失敗、成功分別呈現；讀到那一天（今天的課）也算', () => {
    assert.equal(rereadStatus(t12, cache({ [`calendar:${w}:2026-12`]: 'loading' })).state, 'loading');
    assert.equal(rereadStatus(t12, cache({ [`calendar:${w}:2026-12`]: 'error' })).state, 'failed');
    assert.equal(rereadStatus(t12, cache({ [`calendar:${w}:2026-12`]: 'ok' })).state, 'ok');
    assert.equal(rereadStatus(t12, cache({ [`day:${w}:2026-12-25`]: 'ok' })).state, 'ok');
  });
  it('跨月份序列：只讀到一個月份＝elsewhere，還有 1 處；都讀到才 ok', () => {
    const t = targetsOfAll([day('2026-10-10'), day('2026-12-25')]);
    assert.deepEqual(rereadStatus(t, cache({ [`calendar:${w}:2026-10`]: 'ok' })), { state: 'elsewhere', pending: 1, total: 2, href: '#/settings/2026-12' });
    assert.equal(rereadStatus(t, cache({ [`calendar:${w}:2026-10`]: 'ok', [`calendar:${w}:2026-12`]: 'ok' })).state, 'ok');
  });
  it('其他空間的同名讀取不算（鍵含空間 ID）', () => {
    assert.equal(rereadStatus(t12, cache({ 'calendar:ws_other:2026-12': 'ok' })).state, 'elsewhere');
  });
  it('沒有可以確認的目標：null（不顯示重新讀取的說明）', () => {
    assert.equal(rereadStatus([], cache({})).state, null);
  });
});
