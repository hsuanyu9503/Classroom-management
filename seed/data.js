// 開發測資（全部虛構）。docs/ARCHITECTURE.md §9。
//
// 來源註記：ARCHITECTURE §9 指定沿用 `class-management-next` `754e3a1`
// `poc/stage1/fixtures/canonical-fixtures-v1.0.json` 的虛構座號與姓名。
// M1 製作時無法存取該儲存庫，所以這裡的名冊（座號、姓名）是**為 W1-A 產生的虛構資料**，
// 只沿用 fixtures 的工作空間與班級 ID（WS-SC01／CLASS-606-SC01、WS-A17／CLASS-606-A17）。
// 取得 fixtures 後再替換名冊，並保留本註記。W1-A 不需要點名與請假資料（LV-007 在 W1-C 加入）。
//
// 班級不共用（D-33）：每個班只屬於所在空間的主人，沒有成員或邀請。
// 文件格式與 firestore.rules 的受控寫入結果一致（version、lastOperationId、updatedAt、updatedBy），
// 之後以網頁對這些文件做受控修改時才會通過 Rules。

export const SEED_OPERATION_ID = 'seed';

export const SEED_USERS = Object.freeze([
  { key: 'admin', uid: 'seed-admin', email: 'admin@example.test', displayName: '平台管理者（虛構）', allowlisted: true, admin: true, homeWorkspaceId: 'ws_seed-admin' },
  { key: 'sc01', uid: 'seed-teacher-sc01', email: 'teacher.sc01@example.test', displayName: 'SC01 導師（虛構）', allowlisted: true, homeWorkspaceId: 'WS-SC01' },
  { key: 'a17', uid: 'seed-teacher-a17', email: 'teacher.a17@example.test', displayName: 'A17 導師（虛構）', allowlisted: true, homeWorkspaceId: 'WS-A17' },
  { key: 'multi', uid: 'seed-teacher-multi', email: 'teacher.multi@example.test', displayName: '多班老師（虛構）', allowlisted: true, homeWorkspaceId: 'ws_seed-teacher-multi' },
  { key: 'nobody', uid: 'seed-nobody', email: 'nobody@example.test', displayName: '沒有班級（虛構）', allowlisted: true, homeWorkspaceId: 'ws_seed-nobody' },
  { key: 'stranger', uid: 'seed-stranger', email: 'stranger@example.test', displayName: '未開通（虛構）', allowlisted: false },
]);

export const SEED_CLASSES = Object.freeze([
  { ownerKey: 'sc01', workspaceId: 'WS-SC01', classId: 'CLASS-606-SC01', name: 'SC01 606', termId: '115-1', teachingRole: 'homeroom_teacher', subject: null, rosterSize: 15, code: 'SC01' },
  { ownerKey: 'a17', workspaceId: 'WS-A17', classId: 'CLASS-606-A17', name: 'A17 606', termId: '115-1', teachingRole: 'homeroom_teacher', subject: null, rosterSize: 15, code: 'A17' },
  // teacher.multi：自己的空間中有一個導師班、一個科任班（ARCHITECTURE §9）
  { ownerKey: 'multi', workspaceId: 'ws_seed-teacher-multi', classId: 'CLASS-701-M', name: '701', termId: '115-1', teachingRole: 'homeroom_teacher', subject: null, rosterSize: 10, code: 'M701' },
  { ownerKey: 'multi', workspaceId: 'ws_seed-teacher-multi', classId: 'CLASS-803-M', name: '803', termId: '115-1', teachingRole: 'subject_teacher', subject: '英語', rosterSize: 10, code: 'M803' },
]);

// teacher.multi 的節次設定與課表（星期一～五，每天 7 節、上午 4 節）
export const SEED_SCHEDULE = Object.freeze({
  ownerKey: 'multi',
  periodsByWeekday: Object.fromEntries(['1', '2', '3', '4', '5'].map((d) => [d, { count: 7, amLastPeriod: 4 }])),
  reviewTime: '12:00',
});

export const SEED_TIMETABLE = Object.freeze({
  ownerKey: 'multi',
  termId: '115-1',
  slots: {
    '1-1': { classId: 'CLASS-701-M', subject: '導師時間' },
    '1-3': { classId: 'CLASS-803-M', subject: '英語' },
    '2-2': { classId: 'CLASS-803-M', subject: '英語' },
    '3-1': { classId: 'CLASS-701-M', subject: '國文' },
    '4-5': { classId: 'CLASS-803-M', subject: '英語' },
    '5-6': { classId: 'CLASS-701-M', subject: '班會' },
  },
});

const pad2 = (n) => String(n).padStart(2, '0');

/**
 * 產生 seed 文件。
 * @param {{ now: unknown }} options  now：該 SDK 的 Timestamp（所有時間欄位共用）
 * @returns {{ users: typeof SEED_USERS, docs: { path: string, data: object }[] }}
 */
export function buildSeed({ now }) {
  const byKey = Object.fromEntries(SEED_USERS.map((u) => [u.key, u]));
  const stamp = (uid) => ({ lastOperationId: SEED_OPERATION_ID, updatedAt: now, updatedBy: uid });
  const docs = [];
  const add = (path, data) => docs.push({ path, data });

  for (const u of SEED_USERS) {
    if (!u.allowlisted) continue;
    add(`allowlist/${u.email}`, {
      email: u.email, status: 'active', platformAdmin: !!u.admin, note: '虛構測資', addedBy: byKey.admin.uid,
      addedAt: now, version: 1, ...stamp(byKey.admin.uid),
    });
    add(`principals/${u.uid}`, {
      uid: u.uid, email: u.email, displayName: u.displayName, status: 'active',
      homeWorkspaceId: u.homeWorkspaceId, createdAt: now, version: 1, ...stamp(u.uid),
    });
    add(`workspaces/${u.homeWorkspaceId}`, {
      ownerUid: u.uid, type: 'personal', createdAt: now, lastOperationId: SEED_OPERATION_ID,
    });
    if (u.admin) add(`platformAdmins/${u.uid}`, { uid: u.uid, email: u.email, createdAt: now });
  }

  for (const cls of SEED_CLASSES) {
    const owner = byKey[cls.ownerKey];
    const w = cls.workspaceId;
    const c = cls.classId;
    const base = `workspaces/${w}/classes/${c}`;
    add(base, {
      workspaceId: w, classId: c, name: cls.name, termId: cls.termId, subject: cls.subject,
      teachingRole: cls.teachingRole, status: 'active', createdAt: now, version: 1, ...stamp(owner.uid),
    });
    add(`${base}/meta/roster`, { workspaceId: w, classId: c, version: 1, ...stamp(owner.uid) });
    for (let n = 1; n <= cls.rosterSize; n++) {
      const studentId = `STU-${cls.code}-${pad2(n)}`;
      const enrollmentId = `ENR-${cls.code}-${pad2(n)}`;
      add(`workspaces/${w}/students/${studentId}`, {
        studentId, workspaceId: w, displayName: `虛構學生 ${cls.code}-${pad2(n)}`, status: 'active',
        createdAt: now, createdBy: owner.uid, version: 1, ...stamp(owner.uid),
      });
      add(`workspaces/${w}/enrollments/${enrollmentId}`, {
        enrollmentId, workspaceId: w, classId: c, studentId, seatNo: n, status: 'active', validFrom: now,
        validToExclusive: null, version: 1, createdBy: owner.uid, ...stamp(owner.uid),
      });
    }
  }

  const multi = byKey[SEED_SCHEDULE.ownerKey];
  add(`workspaces/${multi.homeWorkspaceId}/settings/schedule`, {
    periodsByWeekday: SEED_SCHEDULE.periodsByWeekday, reviewTime: SEED_SCHEDULE.reviewTime, version: 1, ...stamp(multi.uid),
  });
  // 課表：每格一份文件（REV-003）
  for (const [slotKey, v] of Object.entries(SEED_TIMETABLE.slots)) {
    add(`workspaces/${multi.homeWorkspaceId}/timetables/${SEED_TIMETABLE.termId}/slots/${slotKey}`, {
      termId: SEED_TIMETABLE.termId, slotKey, classId: v.classId, subject: v.subject, status: 'active', version: 1, ...stamp(multi.uid),
    });
  }

  return { users: SEED_USERS, docs };
}
