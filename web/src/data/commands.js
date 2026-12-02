// W1-A 的受控寫入命令（docs/SPEC.md §4.4、docs/ARCHITECTURE.md §6.1 intent 契約）。
//
// 命令工廠在使用者按下確認時呼叫一次，產生**凍結**的命令（SPEC §4.3 第 1 點）：
//   operationId、commandType、targetType、targetId、expectedVersion、intent 之後不再改變；
//   重送一律用同一份。
// apply 在交易中依讀到的目標內容產生寫入後的內容（不含版本與戳記，由 template.js 補上）。
// 不依賴 Firebase SDK：時間戳記以 TS 佔位符表示。
import { DataError, DataErrorCode } from './errors.js';
import { TS, immutableCopy } from './values.js';
import { allowlistPath, calendarDayPath, classPath, enrollmentPath, principalPath, rosterPath, schedulePath, slotPath, changePath, studentPath, termsPath } from './paths.js';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const MAX_ROSTER_BATCH = 4; // D-40：Rules 實測上限

export function newOperationId() {
  return globalThis.crypto.randomUUID();
}

function invalid(message) {
  return new DataError(DataErrorCode.INVALID_COMMAND, message);
}

function requireActor(actor) {
  if (!actor || typeof actor.uid !== 'string' || !actor.uid) throw invalid('缺少操作者');
  return actor;
}

function requireScope(workspaceId, classId) {
  if (typeof workspaceId !== 'string' || !workspaceId) throw invalid('缺少 workspaceId');
  if (classId !== null && (typeof classId !== 'string' || !classId)) throw invalid('classId 必須是字串或 null');
}

function requireVersion(v) {
  if (!Number.isInteger(v) || v < 0) throw invalid('expectedVersion 必須是 0 以上的整數');
  return v;
}

/** 組出凍結的命令；所有工廠共用 */
function command({ operationId = newOperationId(), actor, commandType, targetType, targetId, targetPath, workspaceId, classId = null, expectedVersion, intent, reads = [] }) {
  if (typeof operationId !== 'string' || !UUID_V4.test(operationId)) throw invalid('operationId 必須是 UUID v4');
  requireActor(actor);
  requireScope(workspaceId, classId);
  // 與呼叫者的輸入隔離：複製後深度凍結，呼叫者之後修改自己的物件不影響命令（REV-015）
  return immutableCopy({
    operationId,
    commandType,
    targetType,
    targetId,
    targetPath,
    workspaceId,
    classId,
    expectedVersion: requireVersion(expectedVersion),
    intent,
    principalId: actor.uid,
    actor: { uid: actor.uid, email: actor.email ?? null },
    reads,
  });
}

// ───────────── 工廠 ─────────────

/** A4：第一次登入建立 principal＋個人空間 ws_{uid} */
export function bootstrap({ actor, displayName, operationId }) {
  const w = `ws_${requireActor(actor).uid}`;
  return command({
    operationId, actor, commandType: 'workspace.bootstrap', targetType: 'principal',
    targetId: `principals/${actor.uid}`, targetPath: principalPath(actor.uid), workspaceId: w,
    expectedVersion: 0, intent: { displayName },
  });
}

export function allowlistAdd({ actor, adminHome, email, note = '', expectedVersion, operationId }) {
  return command({
    operationId, actor, commandType: 'allowlist.add', targetType: 'allowlist', targetId: `allowlist/${email}`,
    targetPath: allowlistPath(email), workspaceId: adminHome, expectedVersion, intent: { email, note },
  });
}

export function allowlistRevoke({ actor, adminHome, email, expectedVersion, operationId }) {
  return command({
    operationId, actor, commandType: 'allowlist.revoke', targetType: 'allowlist', targetId: `allowlist/${email}`,
    targetPath: allowlistPath(email), workspaceId: adminHome, expectedVersion, intent: { email },
  });
}

export function principalDisable({ actor, adminHome, targetUid, expectedVersion, operationId }) {
  return command({
    operationId, actor, commandType: 'principal.disable', targetType: 'principal', targetId: `principals/${targetUid}`,
    targetPath: principalPath(targetUid), workspaceId: adminHome, expectedVersion, intent: { targetUid },
  });
}

export function classCreate({ actor, workspaceId: w, classId: c, name, termId, subject = null, teachingRole, operationId }) {
  return command({
    operationId, actor, commandType: 'class.create', targetType: 'class', targetId: `classes/${c}`,
    targetPath: classPath(w, c), workspaceId: w, classId: c, expectedVersion: 0,
    intent: { name, termId, subject, teachingRole },
  });
}

export function classUpdate({ actor, workspaceId: w, classId: c, name, termId, subject, expectedVersion, operationId }) {
  return command({
    operationId, actor, commandType: 'class.update', targetType: 'class', targetId: `classes/${c}`,
    targetPath: classPath(w, c), workspaceId: w, classId: c, expectedVersion, intent: { name, termId, subject },
  });
}

export function classArchive({ actor, workspaceId: w, classId: c, expectedVersion, operationId }) {
  return command({
    operationId, actor, commandType: 'class.archive', targetType: 'class', targetId: `classes/${c}`,
    targetPath: classPath(w, c), workspaceId: w, classId: c, expectedVersion, intent: {},
  });
}

/**
 * 名冊新增一批（最多 4 人；D-40）。items：[{ studentId, enrollmentId, seatNo, displayName }]
 * expectedVersion 是 classes/{c}/meta/roster 的版本（尚未建立時為 0）。
 */
export function rosterAdd({ actor, workspaceId: w, classId: c, source, items, expectedVersion, operationId }) {
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ROSTER_BATCH) {
    throw invalid(`一批名冊必須是 1–${MAX_ROSTER_BATCH} 人`);
  }
  // 學號（D-44、D-62）：選填，一律以文字保存；沒有＝null
  const clean = items.map(({ studentId, enrollmentId, seatNo, displayName, studentNumber = null }) => ({ studentId, enrollmentId, seatNo, displayName, studentNumber }));
  return command({
    operationId, actor, commandType: 'roster.add', targetType: 'roster', targetId: `classes/${c}/meta/roster`,
    targetPath: rosterPath(w, c), workspaceId: w, classId: c, expectedVersion,
    intent: {
      source,
      items: clean,
      studentIds: clean.map((x) => x.studentId),
      enrollmentIds: clean.map((x) => x.enrollmentId),
      seatNos: clean.map((x) => x.seatNo),
    },
  });
}

export function rosterDeactivate({ actor, workspaceId: w, classId: c, enrollmentId, expectedVersion, operationId }) {
  return command({
    operationId, actor, commandType: 'roster.deactivate', targetType: 'roster', targetId: `classes/${c}/meta/roster`,
    targetPath: rosterPath(w, c), workspaceId: w, classId: c, expectedVersion, intent: { enrollmentId },
    reads: [enrollmentPath(w, enrollmentId)],
  });
}

export function rosterChangeSeat({ actor, workspaceId: w, classId: c, oldEnrollmentId, newEnrollmentId, studentId, newSeatNo, expectedVersion, operationId }) {
  return command({
    operationId, actor, commandType: 'roster.changeSeat', targetType: 'roster', targetId: `classes/${c}/meta/roster`,
    targetPath: rosterPath(w, c), workspaceId: w, classId: c, expectedVersion,
    intent: { oldEnrollmentId, newEnrollmentId, studentId, newSeatNo },
    reads: [enrollmentPath(w, oldEnrollmentId)],
  });
}

export function scheduleUpdate({ actor, workspaceId: w, periodsByWeekday, reviewTime, expectedVersion, operationId }) {
  return command({
    operationId, actor, commandType: 'schedule.update', targetType: 'schedule', targetId: 'settings/schedule',
    targetPath: schedulePath(w), workspaceId: w, expectedVersion, intent: { periodsByWeekday, reviewTime },
  });
}

/** 一格課表（D-41）；status 'removed' 時 classId、subject 為 null */
export function timetableSlotSet({ actor, workspaceId: w, termId, slotKey, classId = null, subject = null, status = 'active', expectedVersion, operationId }) {
  return command({
    operationId, actor, commandType: 'timetableSlot.set', targetType: 'timetableSlot',
    targetId: `timetables/${termId}/slots/${slotKey}`, targetPath: slotPath(w, termId, slotKey), workspaceId: w,
    expectedVersion, intent: { termId, slotKey, classId, subject, status },
  });
}

/** 某天某一節的調課（D-41）；status 'removed' 表示撤回 */
export function timetableChangeSet({ actor, workspaceId: w, date, period, action = null, classId = null, subject = null, note = '', status = 'active', expectedVersion, operationId }) {
  return command({
    operationId, actor, commandType: 'timetableChange.set', targetType: 'timetableChange',
    targetId: `timetableChanges/${date}/periods/${period}`, targetPath: changePath(w, date, period), workspaceId: w,
    expectedVersion, intent: { date, period, action, classId, subject, note, status },
  });
}

/**
 * 學期起訖（D-42）：settings/terms 的一個 termId。status 'removed' 時 startDate、endDateExclusive、label 為 null。
 * expectedVersion 是 settings/terms 整份的版本（學期之間的重疊由網頁端以最新內容檢查）。
 */
export function termSet({ actor, workspaceId: w, termId, startDate = null, endDateExclusive = null, label = null, status = 'active', expectedVersion, operationId }) {
  return command({
    operationId, actor, commandType: 'term.set', targetType: 'terms', targetId: 'settings/terms',
    targetPath: termsPath(w), workspaceId: w, expectedVersion,
    intent: { termId, startDate, endDateExclusive, label, status },
  });
}

/** 上課日曆的例外日（D-42）。type：holiday／no-school／makeup（makeupWeekday 1–7）／event；status 'removed' 表示撤回 */
export function calendarDaySet({ actor, workspaceId: w, date, type = null, makeupWeekday = null, label = null, status = 'active', expectedVersion, operationId }) {
  return command({
    operationId, actor, commandType: 'calendarDay.set', targetType: 'calendarDay', targetId: `calendarDays/${date}`,
    targetPath: calendarDayPath(w, date), workspaceId: w, expectedVersion,
    intent: { date, type, makeupWeekday, label, status },
  });
}

// ───────────── 套用（交易中執行） ─────────────

const stamp = (cmd) => ({ lastOperationId: cmd.operationId, updatedAt: TS, updatedBy: cmd.principalId });

/**
 * @param {object} cmd 凍結的命令
 * @param {{ before: object|null, reads: Record<string, object|null> }} state 交易中讀到的內容
 * @returns {{ target: object, extra: { path: string, data: object }[] }}
 */
export function apply(cmd, { before, reads }) {
  const i = cmd.intent;
  const w = cmd.workspaceId;
  const c = cmd.classId;
  switch (cmd.commandType) {
    case 'workspace.bootstrap':
      return {
        target: { uid: cmd.principalId, email: cmd.actor.email, displayName: i.displayName, status: 'active', homeWorkspaceId: w, createdAt: TS },
        extra: [{ path: `workspaces/${w}`, data: { ownerUid: cmd.principalId, type: 'personal', createdAt: TS, lastOperationId: cmd.operationId } }],
      };
    case 'allowlist.add':
      return {
        target: { platformAdmin: false, ...(before ?? {}), email: i.email, status: 'active', note: i.note, addedBy: cmd.principalId, addedAt: TS },
        extra: [],
      };
    case 'allowlist.revoke':
      return { target: { ...before, status: 'revoked' }, extra: [] };
    case 'principal.disable':
      return { target: { ...before, status: 'disabled' }, extra: [] };
    case 'class.create':
      return {
        target: { workspaceId: w, classId: c, name: i.name, termId: i.termId, subject: i.subject, teachingRole: i.teachingRole, status: 'active', createdAt: TS },
        extra: [],
      };
    case 'class.update':
      return { target: { ...before, name: i.name, termId: i.termId, subject: i.subject }, extra: [] };
    case 'class.archive':
      return { target: { ...before, status: 'archived' }, extra: [] };
    case 'roster.add':
      return {
        target: { ...(before ?? {}), workspaceId: w, classId: c },
        extra: i.items.flatMap((s) => [
          {
            path: studentPath(w, s.studentId),
            data: { studentId: s.studentId, workspaceId: w, displayName: s.displayName, studentNumber: s.studentNumber ?? null, status: 'active', createdAt: TS, createdBy: cmd.principalId, version: 1, ...stamp(cmd) },
          },
          {
            path: enrollmentPath(w, s.enrollmentId),
            data: {
              enrollmentId: s.enrollmentId, workspaceId: w, classId: c, studentId: s.studentId, seatNo: s.seatNo, status: 'active',
              validFrom: TS, validToExclusive: null, version: 1, createdBy: cmd.principalId, ...stamp(cmd),
            },
          },
        ]),
      };
    case 'roster.deactivate': {
      const enr = reads[enrollmentPath(w, i.enrollmentId)];
      if (!enr) throw invalid('找不到在籍資料');
      return {
        target: { ...(before ?? {}), workspaceId: w, classId: c },
        extra: [{ path: enrollmentPath(w, i.enrollmentId), data: { ...enr, status: 'inactive', validToExclusive: TS, version: enr.version + 1, ...stamp(cmd) } }],
      };
    }
    case 'roster.changeSeat': {
      const old = reads[enrollmentPath(w, i.oldEnrollmentId)];
      if (!old) throw invalid('找不到在籍資料');
      return {
        target: { ...(before ?? {}), workspaceId: w, classId: c },
        extra: [
          { path: enrollmentPath(w, i.oldEnrollmentId), data: { ...old, status: 'ended', validToExclusive: TS, version: old.version + 1, ...stamp(cmd) } },
          {
            path: enrollmentPath(w, i.newEnrollmentId),
            data: {
              enrollmentId: i.newEnrollmentId, workspaceId: w, classId: c, studentId: i.studentId, seatNo: i.newSeatNo, status: 'active',
              validFrom: TS, validToExclusive: null, version: 1, createdBy: cmd.principalId, ...stamp(cmd),
            },
          },
        ],
      };
    }
    case 'schedule.update':
      return { target: { ...(before ?? {}), periodsByWeekday: i.periodsByWeekday, reviewTime: i.reviewTime }, extra: [] };
    case 'timetableSlot.set':
      return { target: { ...(before ?? {}), termId: i.termId, slotKey: i.slotKey, classId: i.classId, subject: i.subject, status: i.status }, extra: [] };
    case 'term.set': {
      const { termId, ...entry } = i;
      return { target: { ...(before ?? {}), terms: { ...(before?.terms ?? {}), [termId]: entry } }, extra: [] };
    }
    case 'calendarDay.set':
      return {
        target: { ...(before ?? {}), date: i.date, type: i.type, makeupWeekday: i.makeupWeekday, label: i.label, status: i.status },
        extra: [],
      };
    case 'timetableChange.set':
      return {
        target: { ...(before ?? {}), date: i.date, period: i.period, action: i.action, classId: i.classId, subject: i.subject, note: i.note, status: i.status },
        extra: [],
      };
    default:
      throw invalid(`未知的命令：${cmd.commandType}`);
  }
}
