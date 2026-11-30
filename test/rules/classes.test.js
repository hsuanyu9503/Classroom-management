// 建班與班級設定；空間隔離（D-33；SPEC §5 第 4、7、12 項）
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collection, collectionGroup, doc, getDoc, getDocs } from 'firebase/firestore';
import * as cmd from './commands.js';
import { REVISION, USERS, assertFails, assertSucceeds, commit, dbAs, loadSeed, readRaw, setupEnv, tamper } from './helpers.js';

const SC01 = { w: 'WS-SC01', c: 'CLASS-606-SC01' };
const MULTI = 'ws_seed-teacher-multi';
const classDoc = (x) => `workspaces/${x.w}/classes/${x.c}`;
const CLASS_RE = /^workspaces\/[^/]+\/classes\/[^/]+$/;
let env;

before(async () => { env = await setupEnv('classes'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const owner = () => dbAs(env, USERS.sc01);

// 改了目標後，修訂的 after 也要一起改，才能確定被拒絕的原因是目標本身
function patchTarget(writes, re, fn) {
  const w2 = tamper.patch(writes, re, fn);
  const target = w2.find((x) => re.test(x.path));
  return tamper.patch(w2, REVISION, (x) => ({ ...x, after: target.data }));
}

describe('class.create', () => {
  it('允許：導師班（科目可空）、科任班（有科目）', async () => {
    await assertSucceeds(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'H1' })).writes));
    await assertSucceeds(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'S1', role: 'subject_teacher', subject: '數學' })).writes));
    assert.equal((await readRaw(env, 'workspaces/WS-SC01/classes/S1')).teachingRole, 'subject_teacher');
  });

  it('拒絕：選科任時沒填科目或只有空白（SPEC §5 第 4 項）', async () => {
    for (const subject of [null, '', '   ']) {
      await assertFails(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'S2', role: 'subject_teacher', subject })).writes));
    }
  });

  it('拒絕：建在別人的空間（SPEC §5 第 4 項）', async () => {
    await assertFails(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-A17', c: 'X1' })).writes));
    await assertFails(commit(dbAs(env, USERS.nobody), (await cmd.classCreate(env, USERS.nobody, { w: 'WS-SC01', c: 'X2' })).writes));
    // 建在不存在的空間
    await assertFails(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'ws_no-such', c: 'X3' })).writes));
  });

  it('拒絕：已存在的班級 ID、學期格式錯誤、名稱空白、角色不在清單、ID 格式錯誤', async () => {
    await assertFails(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { ...SC01 })).writes));
    await assertFails(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'T1', termId: '2026' })).writes));
    await assertFails(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'T2', name: ' ' })).writes));
    await assertFails(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'T3', role: 'owner' })).writes));
    await assertFails(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'bad.id' })).writes));
  });

  it('拒絕：班級文件的 workspaceId／classId 與路徑不符、多出欄位', async () => {
    const base = (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'T4' })).writes;
    await assertFails(commit(owner(), patchTarget(base, CLASS_RE, (x) => ({ ...x, workspaceId: 'WS-A17' }))));
    await assertFails(commit(owner(), patchTarget(base, CLASS_RE, (x) => ({ ...x, classId: 'OTHER' }))));
    await assertFails(commit(owner(), patchTarget(base, CLASS_RE, (x) => ({ ...x, ownerUid: USERS.sc01.uid }))));
  });
});

describe('班級讀取：只有空間主人（D-33）', () => {
  it('允許：主人讀與列出自己的班級', async () => {
    await assertSucceeds(getDoc(doc(owner(), classDoc(SC01))));
    const snap = await assertSucceeds(getDocs(collection(dbAs(env, USERS.multi), `workspaces/${MULTI}/classes`)));
    assert.deepEqual(snap.docs.map((d) => d.id).sort(), ['CLASS-701-M', 'CLASS-803-M']);
  });

  it('拒絕：其他老師讀、列出別人的班級；collection group 查詢', async () => {
    for (const u of [USERS.nobody, USERS.a17, USERS.multi]) {
      await assertFails(getDoc(doc(dbAs(env, u), classDoc(SC01))));
      await assertFails(getDocs(collection(dbAs(env, u), `workspaces/${SC01.w}/classes`)));
      await assertFails(getDocs(collectionGroup(dbAs(env, u), 'classes')));
    }
  });

  it('「沒有權限」與「不存在」相同：都被拒絕（SPEC §5 第 12 項）', async () => {
    const db = dbAs(env, USERS.nobody);
    const code = (p) => getDoc(doc(db, p)).then(() => null, (e) => e.code);
    assert.equal(await code(classDoc(SC01)), 'permission-denied');
    assert.equal(await code('workspaces/WS-SC01/classes/NO-SUCH-CLASS'), 'permission-denied');
    assert.equal(await code('workspaces/ws_no-such/classes/X'), 'permission-denied');
  });
});

describe('class.update、class.archive', () => {
  it('拒絕：其他老師修改或封存別人的班級', async () => {
    await assertFails(commit(dbAs(env, USERS.a17), (await cmd.classUpdate(env, USERS.a17, { ...SC01, name: 'x' })).writes));
    await assertFails(commit(dbAs(env, USERS.a17), (await cmd.classArchive(env, USERS.a17, SC01)).writes));
  });

  it('拒絕：修改時改教學角色；修改時同時封存；科任班把科目清空', async () => {
    const { writes } = await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: 'x' });
    await assertFails(commit(owner(), patchTarget(writes, CLASS_RE, (x) => ({ ...x, teachingRole: 'subject_teacher', subject: '英語' }))));
    await assertFails(commit(owner(), patchTarget(writes, CLASS_RE, (x) => ({ ...x, status: 'archived' }))));
    const m = { w: MULTI, c: 'CLASS-803-M' };
    await assertFails(commit(dbAs(env, USERS.multi), (await cmd.classUpdate(env, USERS.multi, { ...m, subject: null })).writes));
    await assertSucceeds(commit(dbAs(env, USERS.multi), (await cmd.classUpdate(env, USERS.multi, { ...m, subject: '英文' })).writes));
  });

  it('拒絕：封存後修改、再次封存、名冊操作', async () => {
    await commit(owner(), (await cmd.classArchive(env, USERS.sc01, SC01)).writes);
    await assertFails(commit(owner(), (await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: 'x' })).writes));
    await assertFails(commit(owner(), (await cmd.classArchive(env, USERS.sc01, SC01)).writes));
    await assertFails(commit(owner(), (await cmd.rosterDeactivate(env, USERS.sc01, { ...SC01, enrollmentId: 'ENR-SC01-01' })).writes));
  });

  it('允許：封存後主人仍可讀取', async () => {
    await commit(owner(), (await cmd.classArchive(env, USERS.sc01, SC01)).writes);
    await assertSucceeds(getDoc(doc(owner(), classDoc(SC01))));
  });
});
