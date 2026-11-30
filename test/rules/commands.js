// W1-A 的受控寫入命令（SPEC §4.4）。每個函式回傳 { opId, writes }，由測試決定是否竄改後送出。
// 這些組裝方式也是 M2 資料存取層的參考。
import { serverTimestamp } from 'firebase/firestore';
import { PRESET_CAPS } from '../../seed/data.js';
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
    intent: {},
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
    after: { ...(before ?? {}), email, status: 'active', note, addedBy: admin.uid, addedAt: ST() },
    intent: { email },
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
  const principal = await readRaw(env, `principals/${actor.uid}`);
  const base = classBase(w, c);
  return controlledWrite({
    actorUid: actor.uid,
    w,
    classId: c,
    commandType: 'class.create',
    targetType: 'class',
    targetId: `classes/${c}`,
    targetPath: base,
    before: null,
    after: {
      workspaceId: w, classId: c, ownerUid: actor.uid, name, termId, subject, ownerTeachingRole: role,
      status: 'active', createdAt: ST(),
    },
    intent: { name, termId, subject, ownerTeachingRole: role },
    extra: [
      (op) => ({
        path: `${base}/members/${actor.uid}`,
        data: {
          uid: actor.uid, email: actor.email, workspaceId: w, classId: c, isOwner: true, rolePreset: role,
          rolePresetVersion: 's2b1-v2', capabilities: PRESET_CAPS[role] ?? [], status: 'active', validFrom: ST(),
          validToExclusive: null, version: 1, createdBy: actor.uid, className: name, termId, subject,
          ownerDisplayName: principal?.displayName ?? '', lastOperationId: op, updatedAt: ST(), updatedBy: actor.uid,
        },
      }),
    ],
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

export async function inviteCreate(env, owner, { w, c, email, rolePreset = 'subject_teacher' }) {
  const path = `${classBase(w, c)}/invites/${email}`;
  const before = await readRaw(env, path);
  const cls = await readRaw(env, classBase(w, c));
  const principal = await readRaw(env, `principals/${owner.uid}`);
  return controlledWrite({
    actorUid: owner.uid,
    w,
    classId: c,
    commandType: 'invite.create',
    targetType: 'invite',
    targetId: `classes/${c}/invites/${email}`,
    targetPath: path,
    before,
    after: {
      email, workspaceId: w, classId: c, rolePreset, status: 'pending', invitedBy: owner.uid, invitedAt: ST(),
      acceptedUid: null, className: cls.name, termId: cls.termId, subject: cls.subject,
      ownerDisplayName: principal.displayName,
    },
    intent: { email, rolePreset },
  });
}

export async function inviteRevoke(env, owner, { w, c, email }) {
  const path = `${classBase(w, c)}/invites/${email}`;
  const before = await readRaw(env, path);
  return controlledWrite({
    actorUid: owner.uid,
    w,
    classId: c,
    commandType: 'invite.revoke',
    targetType: 'invite',
    targetId: `classes/${c}/invites/${email}`,
    targetPath: path,
    before,
    after: { ...before, status: 'revoked' },
    intent: { email },
  });
}

export async function inviteAccept(env, invitee, { w, c }) {
  const email = invitee.email.toLowerCase();
  const invPath = `${classBase(w, c)}/invites/${email}`;
  const inv = await readRaw(env, invPath);
  const memberPath = `${classBase(w, c)}/members/${invitee.uid}`;
  const before = await readRaw(env, memberPath);
  return controlledWrite({
    actorUid: invitee.uid,
    w,
    classId: c,
    commandType: 'invite.accept',
    targetType: 'member',
    targetId: `classes/${c}/members/${invitee.uid}`,
    targetPath: memberPath,
    before,
    after: {
      uid: invitee.uid, email: invitee.email, workspaceId: w, classId: c, isOwner: false, rolePreset: inv.rolePreset,
      rolePresetVersion: 's2b1-v2', capabilities: PRESET_CAPS[inv.rolePreset], status: 'active', validFrom: ST(),
      validToExclusive: null, createdBy: inv.invitedBy, className: inv.className, termId: inv.termId,
      subject: inv.subject, ownerDisplayName: inv.ownerDisplayName,
    },
    intent: { email, inviteVersion: inv.version },
    extra: [
      (op) => ({
        path: invPath,
        data: { ...inv, status: 'accepted', acceptedUid: invitee.uid, version: inv.version + 1, lastOperationId: op, updatedAt: ST(), updatedBy: invitee.uid },
      }),
    ],
  });
}

export async function memberRemove(env, owner, { w, c, memberUid }) {
  const path = `${classBase(w, c)}/members/${memberUid}`;
  const before = await readRaw(env, path);
  return controlledWrite({
    actorUid: owner.uid,
    w,
    classId: c,
    commandType: 'member.remove',
    targetType: 'member',
    targetId: `classes/${c}/members/${memberUid}`,
    targetPath: path,
    before,
    after: { ...before, status: 'revoked', validToExclusive: ST() },
    intent: { memberUid },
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
        studentId: s.studentId, workspaceId: w, displayName: s.displayName, status: 'active', createdAt: ST(),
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
      studentIds: students.map((s) => s.studentId),
      items: students.map((s) => ({ enrollmentId: s.enrollmentId, studentId: s.studentId, seatNo: s.seatNo })),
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
