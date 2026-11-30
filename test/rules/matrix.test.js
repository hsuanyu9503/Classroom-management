// REV-007：命令 × 身分的權限矩陣（每格各自重新 seed）。
// 預期：空間內的命令只有「有效的空間主人」允許；管理命令只有「有效的平台管理者」允許；其餘一律拒絕。
import { after, before, describe, it } from 'node:test';
import * as cmd from './commands.js';
import { USERS, assertFails, assertSucceeds, commit, dbAnon, dbAs, loadSeed, readRaw, setupEnv, writeRaw } from './helpers.js';

const SC01 = { w: 'WS-SC01', c: 'CLASS-606-SC01' };
let env;

before(async () => { env = await setupEnv('matrix'); });
after(async () => { await env.cleanup(); });

const one = { studentId: 'MX1', enrollmentId: 'MXE1', displayName: '虛構學生 MX', seatNo: 60 };

// 空間 WS-SC01 內的命令（actor 以自己的身分組裝）
const SPACE_COMMANDS = {
  'class.create': (a) => cmd.classCreate(env, a, { w: SC01.w, c: 'MX-C' }),
  'class.update': (a) => cmd.classUpdate(env, a, { ...SC01, name: '矩陣' }),
  'class.archive': (a) => cmd.classArchive(env, a, SC01),
  'roster.add': (a) => cmd.rosterAdd(env, a, { ...SC01, students: [one] }),
  'roster.deactivate': (a) => cmd.rosterDeactivate(env, a, { ...SC01, enrollmentId: 'ENR-SC01-01' }),
  'roster.changeSeat': (a) => cmd.rosterChangeSeat(env, a, { ...SC01, oldEnrollmentId: 'ENR-SC01-02', newEnrollmentId: 'MXE2', newSeatNo: 61 }),
  'schedule.update': (a) => cmd.scheduleUpdate(env, a, { w: SC01.w, periodsByWeekday: { 1: { count: 7, amLastPeriod: 4 } } }),
  'timetableSlot.set': (a) => cmd.timetableSlotSet(env, a, { w: SC01.w, termId: '115-1', slotKey: '1-1', classId: SC01.c, subject: '導師時間' }),
  'timetableChange.set': (a) => cmd.timetableChangeSet(env, a, { w: SC01.w, date: '2026-12-01', period: 1, action: 'cancel' }),
};

// 平台管理命令（收據放在 actor 自己的空間）
const ADMIN_COMMANDS = {
  'allowlist.add': (a) => cmd.allowlistAdd(env, a, 'matrix@example.test'),
  'allowlist.revoke': (a) => cmd.allowlistRevoke(env, a, USERS.a17.email),
  'principal.disable': (a) => cmd.principalDisable(env, a, USERS.nobody.uid),
};

const revokeAllowlist = (u) => async () =>
  writeRaw(env, `allowlist/${u.email}`, { ...(await readRaw(env, `allowlist/${u.email}`)), status: 'revoked' });
const disablePrincipal = (u) => async () =>
  writeRaw(env, `principals/${u.uid}`, { ...(await readRaw(env, `principals/${u.uid}`)), status: 'disabled' });

// 身分：actor 用來組裝命令；db 用來送出；setup 在送出前改變狀態
const IDENTITIES = {
  '空間主人（sc01）': { actor: USERS.sc01, db: () => dbAs(env, USERS.sc01), space: true },
  '其他老師（a17）': { actor: USERS.a17, db: () => dbAs(env, USERS.a17) },
  '未建班老師（nobody）': { actor: USERS.nobody, db: () => dbAs(env, USERS.nobody) },
  '平台管理者（admin）': { actor: USERS.admin, db: () => dbAs(env, USERS.admin), admin: true },
  '未開通（stranger）': { actor: USERS.stranger, db: () => dbAs(env, USERS.stranger) },
  '主人：白名單已撤銷': { actor: USERS.sc01, db: () => dbAs(env, USERS.sc01), setup: revokeAllowlist(USERS.sc01) },
  '主人：帳號已停用': { actor: USERS.sc01, db: () => dbAs(env, USERS.sc01), setup: disablePrincipal(USERS.sc01) },
  '主人：email 未驗證': { actor: USERS.sc01, db: () => dbAs(env, USERS.sc01, { email_verified: false }) },
  '主人：非 Google 登入': { actor: USERS.sc01, db: () => dbAs(env, USERS.sc01, { firebase: { sign_in_provider: 'password' } }) },
  '管理者：白名單已撤銷': { actor: USERS.admin, db: () => dbAs(env, USERS.admin), setup: revokeAllowlist(USERS.admin) },
  '管理者：帳號已停用': { actor: USERS.admin, db: () => dbAs(env, USERS.admin), setup: disablePrincipal(USERS.admin) },
  '未登入': { actor: USERS.sc01, db: () => dbAnon(env) },
};

async function runCase(identity, build, adminCommand = false) {
  await env.clearFirestore();
  await loadSeed(env);
  // stranger 沒有 principal 與空間：改用 sc01（空間命令）或 admin（管理命令）組裝，再以 stranger 身分送出（冒用）
  let built;
  if (identity.actor === USERS.stranger) {
    built = await build(adminCommand ? USERS.admin : USERS.sc01);
  } else {
    built = await build(identity.actor);
  }
  if (identity.setup) await identity.setup();
  return commit(identity.db(), built.writes);
}

describe('權限矩陣：空間命令（WS-SC01）', () => {
  for (const [idName, identity] of Object.entries(IDENTITIES)) {
    for (const [cmdName, build] of Object.entries(SPACE_COMMANDS)) {
      const expect = identity.space ? 'allow' : 'deny';
      it(`${cmdName} × ${idName} → ${expect}`, async () => {
        const p = runCase(identity, build);
        await (expect === 'allow' ? assertSucceeds(p) : assertFails(p));
      });
    }
  }
});

describe('權限矩陣：平台管理命令', () => {
  for (const [idName, identity] of Object.entries(IDENTITIES)) {
    for (const [cmdName, build] of Object.entries(ADMIN_COMMANDS)) {
      const expect = identity.admin ? 'allow' : 'deny';
      it(`${cmdName} × ${idName} → ${expect}`, async () => {
        const p = runCase(identity, build, true);
        await (expect === 'allow' ? assertSucceeds(p) : assertFails(p));
      });
    }
  }
});
