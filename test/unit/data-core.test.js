// 資料層純函式：錯誤對應、比較、命令 intent 契約、樣板、完整命令比對（HANDOFF §4.1 M2 Gate）
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as C from '../../web/src/data/commands.js';
import { DataErrorCode, SubmitStatus, classifyError } from '../../web/src/data/errors.js';
import { RECEIPT_COMMAND_FIELDS, buildWrites, compareReceipt } from '../../web/src/data/template.js';
import { TS, changedFields, deepEqual, materialize } from '../../web/src/data/values.js';

const actor = { uid: 'u1', email: 'u1@example.test' };
const w = 'ws_u1';
const op = '11111111-1111-4111-8111-111111111111';

describe('classifyError（ARCHITECTURE §6 錯誤對應）', () => {
  const cases = [
    [{ code: DataErrorCode.VERSION_CONFLICT }, false, SubmitStatus.CONFLICT],
    [{ code: DataErrorCode.ALREADY_BOOTSTRAPPED }, false, SubmitStatus.CONFLICT],
    [{ code: DataErrorCode.OPERATION_REUSE_MISMATCH }, false, SubmitStatus.MISMATCH],
    [{ code: 'permission-denied' }, false, SubmitStatus.FORBIDDEN],
    [{ code: 'permission-denied' }, true, SubmitStatus.UNKNOWN_FORBIDDEN],
    [{ code: 'unauthenticated' }, true, SubmitStatus.UNKNOWN_FORBIDDEN],
    [{ code: 'unavailable' }, false, SubmitStatus.UNKNOWN],
    [{ code: 'deadline-exceeded' }, false, SubmitStatus.UNKNOWN],
    [{ code: 'aborted' }, false, SubmitStatus.UNKNOWN],
    [{ code: 'resource-exhausted' }, false, SubmitStatus.UNKNOWN],
    [new TypeError('Failed to fetch'), false, SubmitStatus.UNKNOWN],
    [{ code: 'invalid-argument' }, false, SubmitStatus.ERROR],
    [{ code: 'invalid-argument' }, true, SubmitStatus.UNKNOWN],
  ];
  for (const [err, afterUnknown, expected] of cases) {
    it(`${err.code ?? err.name}${afterUnknown ? '（結果不明之後）' : ''} → ${expected}`, () => {
      assert.equal(classifyError(err, { afterUnknown }).status, expected);
    });
  }
  it('resource-exhausted 標示免費額度用完（E3），其他不標示', () => {
    assert.equal(classifyError({ code: 'resource-exhausted' }).quota, true);
    assert.equal(classifyError({ code: 'unavailable' }).quota, false);
  });
});

describe('values', () => {
  it('deepEqual：map、list、有 isEqual 的物件', () => {
    assert.ok(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }));
    assert.ok(!deepEqual({ a: 1 }, { a: 1, b: undefined }));
    assert.ok(!deepEqual([1, 2], [2, 1]));
    const t = (v) => ({ isEqual: (o) => o.v === v, v });
    assert.ok(deepEqual(t(1), t(1)));
  });
  it('changedFields：排序、不重複、時間戳記一定算變動', () => {
    assert.deepEqual(changedFields({ a: 1, b: 2, t: 'x' }, { a: 1, b: 3, t: TS, c: 4 }), ['b', 'c', 't']);
  });
  it('materialize：遞迴換掉佔位符', () => {
    assert.deepEqual(materialize({ a: TS, b: [TS, { c: TS }], d: 1 }, () => 'NOW'), { a: 'NOW', b: ['NOW', { c: 'NOW' }], d: 1 });
  });
});

// 每個命令：兩組不同的業務輸入（同一 operationId）
const COMMAND_CASES = {
  'workspace.bootstrap': [() => C.bootstrap({ actor, displayName: 'A', operationId: op }), () => C.bootstrap({ actor, displayName: 'B', operationId: op })],
  'allowlist.add': [
    () => C.allowlistAdd({ actor, adminHome: w, email: 'x@example.test', note: 'A', expectedVersion: 0, operationId: op }),
    () => C.allowlistAdd({ actor, adminHome: w, email: 'x@example.test', note: 'B', expectedVersion: 0, operationId: op }),
  ],
  'allowlist.revoke': [
    () => C.allowlistRevoke({ actor, adminHome: w, email: 'x@example.test', expectedVersion: 1, operationId: op }),
    () => C.allowlistRevoke({ actor, adminHome: w, email: 'y@example.test', expectedVersion: 1, operationId: op }),
  ],
  'principal.disable': [
    () => C.principalDisable({ actor, adminHome: w, targetUid: 'a', expectedVersion: 1, operationId: op }),
    () => C.principalDisable({ actor, adminHome: w, targetUid: 'b', expectedVersion: 1, operationId: op }),
  ],
  'class.create': [
    () => C.classCreate({ actor, workspaceId: w, classId: 'C1', name: '701', termId: '115-1', teachingRole: 'homeroom_teacher', operationId: op }),
    () => C.classCreate({ actor, workspaceId: w, classId: 'C1', name: '702', termId: '115-1', teachingRole: 'homeroom_teacher', operationId: op }),
  ],
  'class.update': [
    () => C.classUpdate({ actor, workspaceId: w, classId: 'C1', name: 'A', termId: '115-1', subject: null, expectedVersion: 1, operationId: op }),
    () => C.classUpdate({ actor, workspaceId: w, classId: 'C1', name: 'A', termId: '115-2', subject: null, expectedVersion: 1, operationId: op }),
  ],
  'class.archive': [
    () => C.classArchive({ actor, workspaceId: w, classId: 'C1', expectedVersion: 1, operationId: op }),
    () => C.classArchive({ actor, workspaceId: w, classId: 'C2', expectedVersion: 1, operationId: op }),
  ],
  'roster.add': [
    () => C.rosterAdd({ actor, workspaceId: w, classId: 'C1', source: 'paste', items: [{ studentId: 'S1', enrollmentId: 'E1', seatNo: 1, displayName: '甲' }], expectedVersion: 0, operationId: op }),
    () => C.rosterAdd({ actor, workspaceId: w, classId: 'C1', source: 'paste', items: [{ studentId: 'S1', enrollmentId: 'E1', seatNo: 1, displayName: '乙' }], expectedVersion: 0, operationId: op }),
  ],
  'roster.deactivate': [
    () => C.rosterDeactivate({ actor, workspaceId: w, classId: 'C1', enrollmentId: 'E1', expectedVersion: 2, operationId: op }),
    () => C.rosterDeactivate({ actor, workspaceId: w, classId: 'C1', enrollmentId: 'E2', expectedVersion: 2, operationId: op }),
  ],
  'roster.changeSeat': [
    () => C.rosterChangeSeat({ actor, workspaceId: w, classId: 'C1', oldEnrollmentId: 'E1', newEnrollmentId: 'E9', studentId: 'S1', newSeatNo: 5, expectedVersion: 2, operationId: op }),
    () => C.rosterChangeSeat({ actor, workspaceId: w, classId: 'C1', oldEnrollmentId: 'E1', newEnrollmentId: 'E9', studentId: 'S1', newSeatNo: 6, expectedVersion: 2, operationId: op }),
  ],
  'schedule.update': [
    () => C.scheduleUpdate({ actor, workspaceId: w, periodsByWeekday: { 1: { count: 7, amLastPeriod: 4 } }, reviewTime: '12:00', expectedVersion: 0, operationId: op }),
    () => C.scheduleUpdate({ actor, workspaceId: w, periodsByWeekday: { 1: { count: 7, amLastPeriod: 4 } }, reviewTime: '13:00', expectedVersion: 0, operationId: op }),
  ],
  'timetableSlot.set': [
    () => C.timetableSlotSet({ actor, workspaceId: w, termId: '115-1', slotKey: '1-1', classId: 'C1', subject: '國文', expectedVersion: 0, operationId: op }),
    () => C.timetableSlotSet({ actor, workspaceId: w, termId: '115-1', slotKey: '1-1', classId: 'C1', subject: '數學', expectedVersion: 0, operationId: op }),
  ],
  'timetableChange.set': [
    () => C.timetableChangeSet({ actor, workspaceId: w, date: '2026-12-01', period: 2, action: 'cancel', expectedVersion: 0, operationId: op }),
    () => C.timetableChangeSet({ actor, workspaceId: w, date: '2026-12-01', period: 2, action: 'cancel', note: '補課', expectedVersion: 0, operationId: op }),
  ],
};

// ARCHITECTURE §6.1 intent 契約
const INTENT_KEYS = {
  'workspace.bootstrap': ['displayName'],
  'allowlist.add': ['email', 'note'],
  'allowlist.revoke': ['email'],
  'principal.disable': ['targetUid'],
  'class.create': ['name', 'subject', 'teachingRole', 'termId'],
  'class.update': ['name', 'subject', 'termId'],
  'class.archive': [],
  'roster.add': ['enrollmentIds', 'items', 'seatNos', 'source', 'studentIds'],
  'roster.deactivate': ['enrollmentId'],
  'roster.changeSeat': ['newEnrollmentId', 'newSeatNo', 'oldEnrollmentId', 'studentId'],
  'schedule.update': ['periodsByWeekday', 'reviewTime'],
  'timetableSlot.set': ['classId', 'slotKey', 'status', 'subject', 'termId'],
  'timetableChange.set': ['action', 'classId', 'date', 'note', 'period', 'status', 'subject'],
};

describe('命令工廠（intent 契約、凍結）', () => {
  it('涵蓋全部 13 種命令', () => {
    assert.deepEqual(Object.keys(COMMAND_CASES).sort(), Object.keys(INTENT_KEYS).sort());
    assert.equal(Object.keys(COMMAND_CASES).length, 13);
  });
  for (const [type, [make]] of Object.entries(COMMAND_CASES)) {
    it(`${type}：intent 欄位符合契約，命令深度凍結`, () => {
      const cmd = make();
      assert.equal(cmd.commandType, type);
      assert.deepEqual(Object.keys(cmd.intent).sort(), INTENT_KEYS[type]);
      assert.ok(Object.isFrozen(cmd) && Object.isFrozen(cmd.intent));
      assert.throws(() => { cmd.intent.x = 1; });
    });
  }
  it('operationId 必須是 UUID v4；沒有指定時自動產生', () => {
    assert.throws(() => C.classArchive({ actor, workspaceId: w, classId: 'C1', expectedVersion: 1, operationId: 'abc' }), /UUID/);
    assert.match(C.classArchive({ actor, workspaceId: w, classId: 'C1', expectedVersion: 1 }).operationId, /^[0-9a-f-]{36}$/);
  });
  it('名冊一批 1–4 人（D-40）', () => {
    const it4 = (n) => Array.from({ length: n }, (_, i) => ({ studentId: `S${i}`, enrollmentId: `E${i}`, seatNo: i + 1, displayName: 'x' }));
    assert.doesNotThrow(() => C.rosterAdd({ actor, workspaceId: w, classId: 'C', source: 'paste', items: it4(4), expectedVersion: 0 }));
    assert.throws(() => C.rosterAdd({ actor, workspaceId: w, classId: 'C', source: 'paste', items: it4(5), expectedVersion: 0 }));
    assert.throws(() => C.rosterAdd({ actor, workspaceId: w, classId: 'C', source: 'paste', items: [], expectedVersion: 0 }));
  });
  it('bootstrap 的空間一律是 ws_{uid}', () => {
    assert.equal(C.bootstrap({ actor, displayName: 'A' }).workspaceId, 'ws_u1');
  });
});

describe('完整命令比對（M2 Gate：同一 operationId、不同輸入 → OPERATION_REUSE_MISMATCH）', () => {
  const receiptOf = (cmd) => {
    const before = cmd.expectedVersion === 0 ? null : { version: cmd.expectedVersion };
    const reads = Object.fromEntries(cmd.reads.map((p) => [p, { version: 1, studentId: 'S1' }]));
    return buildWrites(cmd, { before, reads }).find((x) => x.path.includes('/operationReceipts/')).data;
  };
  for (const [type, [a, b]] of Object.entries(COMMAND_CASES)) {
    it(`${type}：相同命令＝相同；不同輸入＝不同`, () => {
      const r = receiptOf(a());
      assert.equal(compareReceipt(r, a()).same, true);
      const diff = compareReceipt(r, b());
      assert.equal(diff.same, false);
      assert.ok(diff.differences.length > 0);
    });
  }
  it('expectedVersion 不同也算不同（相同版本、不同版本都要比對）', () => {
    const cmd = C.classArchive({ actor, workspaceId: w, classId: 'C1', expectedVersion: 1, operationId: op });
    const r = receiptOf(cmd);
    assert.deepEqual(compareReceipt(r, C.classArchive({ actor, workspaceId: w, classId: 'C1', expectedVersion: 2, operationId: op })).differences, ['expectedVersion']);
  });
  it('比對欄位涵蓋 ARCHITECTURE §6 的命令欄位', () => {
    for (const k of ['commandType', 'targetType', 'targetId', 'expectedVersion', 'intent', 'principalId', 'workspaceId', 'classId']) {
      assert.ok(RECEIPT_COMMAND_FIELDS.includes(k), k);
    }
  });
});

describe('buildWrites（受控寫入樣板）', () => {
  it('版本不符時丟出 VERSION_CONFLICT，不產生寫入', () => {
    const cmd = C.classArchive({ actor, workspaceId: w, classId: 'C1', expectedVersion: 1, operationId: op });
    assert.throws(() => buildWrites(cmd, { before: { version: 2, status: 'active' } }), (e) => e.code === DataErrorCode.VERSION_CONFLICT);
    assert.throws(() => buildWrites(cmd, { before: null }), (e) => e.code === DataErrorCode.VERSION_CONFLICT);
  });
  it('產生目標、修訂、收據、事件、稽核；修訂 changedFields 正確', () => {
    const before = { name: 'A', termId: '115-1', subject: null, version: 3, lastOperationId: 'x', updatedAt: 'old', updatedBy: 'u1' };
    const cmd = C.classUpdate({ actor, workspaceId: w, classId: 'C1', name: 'B', termId: '115-1', subject: null, expectedVersion: 3, operationId: op });
    const writes = buildWrites(cmd, { before });
    assert.deepEqual(writes.map((x) => x.path.replace(/[0-9a-f-]{36}/, 'OP')), [
      'workspaces/ws_u1/classes/C1',
      'workspaces/ws_u1/classes/C1/revisions/4',
      'workspaces/ws_u1/operationReceipts/OP',
      'workspaces/ws_u1/events/OP',
      'workspaces/ws_u1/auditLog/OP',
    ]);
    const rev = writes[1].data;
    assert.deepEqual(rev.changedFields, ['lastOperationId', 'name', 'updatedAt', 'version']);
    assert.equal(writes[0].data.version, 4);
    assert.equal(writes[2].data.currentVersion, 4);
  });
  it('roster.add：每人一份學生與在籍，帶本次 operationId', () => {
    const cmd = COMMAND_CASES['roster.add'][0]();
    const writes = buildWrites(cmd, { before: null });
    assert.ok(writes.some((x) => x.path === 'workspaces/ws_u1/students/S1' && x.data.lastOperationId === op));
    assert.ok(writes.some((x) => x.path === 'workspaces/ws_u1/enrollments/E1' && x.data.seatNo === 1));
  });
});
