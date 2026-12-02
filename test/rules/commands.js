// W1-A 的受控寫入命令（SPEC §4.4）。每個函式回傳 { opId, writes }，由測試決定是否竄改後送出。
// 這些組裝方式也是 M2 資料存取層的參考。
import { serverTimestamp } from 'firebase/firestore';
import { controlledWrite, readRaw } from './helpers.js';

const ST = () => serverTimestamp();
const classBase = (w, c) => `workspaces/${w}/classes/${c}`;

async function homeOf(env, uid) {
  return (await readRaw(env, `principals/${uid}`)).homeWorkspaceId;
}

// A4：第一次登入建立 principal＋個人空間
export function bootstrap(person, { displayName = person.displayName ?? '新老師（虛構）', opId } = {}) {
  const w = `ws_${person.uid}`;
  return controlledWrite({
    opId,
    actorUid: person.uid,
    w,
    commandType: 'workspace.bootstrap',
    targetType: 'principal',
    targetId: `principals/${person.uid}`,
    targetPath: `principals/${person.uid}`,
    before: null,
    after: {
      uid: person.uid, email: person.email, displayName, status: 'active', homeWorkspaceId: w, createdAt: ST(),
    },
    intent: { displayName },
    extra: [
      (op) => ({
        path: `workspaces/${w}`,
        data: { ownerUid: person.uid, type: 'personal', createdAt: ST(), lastOperationId: op },
      }),
    ],
  });
}

export async function allowlistAdd(env, admin, email, { note = '' } = {}) {
  const before = await readRaw(env, `allowlist/${email}`);
  return controlledWrite({
    actorUid: admin.uid,
    w: await homeOf(env, admin.uid),
    commandType: 'allowlist.add',
    targetType: 'allowlist',
    targetId: `allowlist/${email}`,
    targetPath: `allowlist/${email}`,
    before,
    after: { platformAdmin: false, ...(before ?? {}), email, status: 'active', note, addedBy: admin.uid, addedAt: ST() },
    intent: { email, note },
  });
}

export async function allowlistRevoke(env, admin, email) {
  const before = await readRaw(env, `allowlist/${email}`);
  return controlledWrite({
    actorUid: admin.uid,
    w: await homeOf(env, admin.uid),
    commandType: 'allowlist.revoke',
    targetType: 'allowlist',
    targetId: `allowlist/${email}`,
    targetPath: `allowlist/${email}`,
    before,
    after: { ...before, status: 'revoked' },
    intent: { email },
  });
}

export async function principalDisable(env, admin, targetUid) {
  const before = await readRaw(env, `principals/${targetUid}`);
  return controlledWrite({
    actorUid: admin.uid,
    w: await homeOf(env, admin.uid),
    commandType: 'principal.disable',
    targetType: 'principal',
    targetId: `principals/${targetUid}`,
    targetPath: `principals/${targetUid}`,
    before,
    after: { ...before, status: 'disabled' },
    intent: { targetUid },
  });
}

export async function classCreate(env, actor, { w, c, name = '701', termId = '115-1', subject = null, role = 'homeroom_teacher' }) {
  return controlledWrite({
    actorUid: actor.uid,
    w,
    classId: c,
    commandType: 'class.create',
    targetType: 'class',
    targetId: `classes/${c}`,
    targetPath: classBase(w, c),
    before: null,
    after: { workspaceId: w, classId: c, name, termId, subject, teachingRole: role, status: 'active', createdAt: ST() },
    intent: { name, termId, subject, teachingRole: role },
  });
}

export async function classUpdate(env, actor, { w, c, name, termId, subject, opId }) {
  const before = await readRaw(env, classBase(w, c));
  const next = { name: name ?? before.name, termId: termId ?? before.termId, subject: subject === undefined ? before.subject : subject };
  return controlledWrite({
    opId,
    actorUid: actor.uid,
    w,
    classId: c,
    commandType: 'class.update',
    targetType: 'class',
    targetId: `classes/${c}`,
    targetPath: classBase(w, c),
    before,
    after: { ...before, ...next },
    intent: next,
  });
}

export async function classArchive(env, actor, { w, c }) {
  const before = await readRaw(env, classBase(w, c));
  return controlledWrite({
    actorUid: actor.uid,
    w,
    classId: c,
    commandType: 'class.archive',
    targetType: 'class',
    targetId: `classes/${c}`,
    targetPath: classBase(w, c),
    before,
    after: { ...before, status: 'archived' },
    intent: {},
  });
}

async function rosterWrite(env, owner, { w, c, commandType, intent, extra }) {
  const path = `${classBase(w, c)}/meta/roster`;
  const before = await readRaw(env, path);
  return controlledWrite({
    actorUid: owner.uid,
    w,
    classId: c,
    commandType,
    targetType: 'roster',
    targetId: `classes/${c}/meta/roster`,
    targetPath: path,
    before,
    after: { ...(before ?? {}), workspaceId: w, classId: c },
    intent,
    extra,
  });
}

/** students: [{ studentId, enrollmentId, displayName, seatNo }] */
export async function rosterAdd(env, owner, { w, c, students, source = 'import' }) {
  const extra = students.flatMap((s) => [
    (op) => ({
      path: `workspaces/${w}/students/${s.studentId}`,
      data: {
        studentId: s.studentId, workspaceId: w, displayName: s.displayName, studentNumber: s.studentNumber ?? null, status: 'active', createdAt: ST(),
        createdBy: owner.uid, version: 1, lastOperationId: op, updatedAt: ST(), updatedBy: owner.uid,
      },
    }),
    (op) => ({
      path: `workspaces/${w}/enrollments/${s.enrollmentId}`,
      data: {
        enrollmentId: s.enrollmentId, workspaceId: w, classId: c, studentId: s.studentId, seatNo: s.seatNo,
        status: 'active', validFrom: ST(), validToExclusive: null, version: 1, createdBy: owner.uid,
        lastOperationId: op, updatedAt: ST(), updatedBy: owner.uid,
      },
    }),
  ]);
  return rosterWrite(env, owner, {
    w,
    c,
    commandType: 'roster.add',
    intent: {
      source,
      items: students.map((s) => ({ studentId: s.studentId, enrollmentId: s.enrollmentId, seatNo: s.seatNo, displayName: s.displayName, studentNumber: s.studentNumber ?? null })),
      studentIds: students.map((s) => s.studentId),
      enrollmentIds: students.map((s) => s.enrollmentId),
      seatNos: students.map((s) => s.seatNo),
    },
    extra,
  });
}

export async function rosterDeactivate(env, owner, { w, c, enrollmentId }) {
  const path = `workspaces/${w}/enrollments/${enrollmentId}`;
  const enr = await readRaw(env, path);
  return rosterWrite(env, owner, {
    w,
    c,
    commandType: 'roster.deactivate',
    intent: { enrollmentId },
    extra: [
      (op) => ({
        path,
        data: { ...enr, status: 'inactive', validToExclusive: ST(), version: enr.version + 1, lastOperationId: op, updatedAt: ST(), updatedBy: owner.uid },
      }),
    ],
  });
}

export async function rosterChangeSeat(env, owner, { w, c, oldEnrollmentId, newEnrollmentId, newSeatNo }) {
  const oldPath = `workspaces/${w}/enrollments/${oldEnrollmentId}`;
  const old = await readRaw(env, oldPath);
  return rosterWrite(env, owner, {
    w,
    c,
    commandType: 'roster.changeSeat',
    intent: { oldEnrollmentId, newEnrollmentId, studentId: old.studentId, newSeatNo },
    extra: [
      (op) => ({
        path: oldPath,
        data: { ...old, status: 'ended', validToExclusive: ST(), version: old.version + 1, lastOperationId: op, updatedAt: ST(), updatedBy: owner.uid },
      }),
      (op) => ({
        path: `workspaces/${w}/enrollments/${newEnrollmentId}`,
        data: {
          enrollmentId: newEnrollmentId, workspaceId: w, classId: c, studentId: old.studentId, seatNo: newSeatNo,
          status: 'active', validFrom: ST(), validToExclusive: null, version: 1, createdBy: owner.uid,
          lastOperationId: op, updatedAt: ST(), updatedBy: owner.uid,
        },
      }),
    ],
  });
}

// ───────────── 節次設定、課表、調課（D-27、D-35） ─────────────

export async function scheduleUpdate(env, owner, { w, periodsByWeekday, reviewTime = '12:00', opId }) {
  const path = `workspaces/${w}/settings/schedule`;
  const before = await readRaw(env, path);
  return controlledWrite({
    opId,
    actorUid: owner.uid,
    w,
    commandType: 'schedule.update',
    targetType: 'schedule',
    targetId: 'settings/schedule',
    targetPath: path,
    before,
    after: { ...(before ?? {}), periodsByWeekday, reviewTime },
    intent: { periodsByWeekday, reviewTime },
  });
}

/** 設定一格課表（D-35、REV-003）；status 'removed' 時 classId、subject 為 null */
export async function timetableSlotSet(env, owner, { w, termId, slotKey, classId = null, subject = null, status = 'active', opId }) {
  const path = `workspaces/${w}/timetables/${termId}/slots/${slotKey}`;
  const before = await readRaw(env, path);
  return controlledWrite({
    opId,
    actorUid: owner.uid,
    w,
    commandType: 'timetableSlot.set',
    targetType: 'timetableSlot',
    targetId: `timetables/${termId}/slots/${slotKey}`,
    targetPath: path,
    before,
    after: { ...(before ?? {}), termId, slotKey, classId, subject, status },
    intent: { termId, slotKey, classId, subject, status },
  });
}

/** 設定某天某一節的調課（D-35、REV-003）；status 'removed' 表示撤回這筆調課 */
export async function timetableChangeSet(env, owner, {
  w, date, period, action = 'replace', classId = null, subject = null, note = '', status = 'active', opId,
}) {
  const path = `workspaces/${w}/timetableChanges/${date}/periods/${period}`;
  const before = await readRaw(env, path);
  return controlledWrite({
    opId,
    actorUid: owner.uid,
    w,
    commandType: 'timetableChange.set',
    targetType: 'timetableChange',
    targetId: `timetableChanges/${date}/periods/${period}`,
    targetPath: path,
    before,
    after: { ...(before ?? {}), date, period, action, classId, subject, note, status },
    intent: { date, period, action, classId, subject, note, status },
  });
}

/** 學期起訖（D-42）：settings/terms 的一個 termId；status 'removed' 時其他欄位為 null */
export async function termSet(env, owner, { w, termId, startDate = null, endDateExclusive = null, label = null, status = 'active', opId }) {
  const path = `workspaces/${w}/settings/terms`;
  const before = await readRaw(env, path);
  const entry = { startDate, endDateExclusive, label, status };
  return controlledWrite({
    opId,
    actorUid: owner.uid,
    w,
    commandType: 'term.set',
    targetType: 'terms',
    targetId: 'settings/terms',
    targetPath: path,
    before,
    after: { ...(before ?? {}), terms: { ...(before?.terms ?? {}), [termId]: entry } },
    intent: { termId, ...entry },
  });
}

/** 上課日曆的例外日（D-42）；status 'removed' 時 type、makeupWeekday、label 為 null */
export async function calendarDaySet(env, owner, { w, date, type = 'holiday', makeupWeekday = null, label = '假日（虛構）', status = 'active', opId }) {
  const path = `workspaces/${w}/calendarDays/${date}`;
  const before = await readRaw(env, path);
  return controlledWrite({
    opId,
    actorUid: owner.uid,
    w,
    commandType: 'calendarDay.set',
    targetType: 'calendarDay',
    targetId: `calendarDays/${date}`,
    targetPath: path,
    before,
    after: { ...(before ?? {}), date, type, makeupWeekday, label, status },
    intent: { date, type, makeupWeekday, label, status },
  });
}
