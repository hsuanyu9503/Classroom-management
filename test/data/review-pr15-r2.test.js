// PR #15 第 2 輪複驗（REV-044-R2、姓名比對方案 B）的資料層測試（Firestore Emulator；虛構資料）。
// 讀取次數以 countReads（實際完成的 Firestore 讀取）計；「讀取回呼是否開始」另由單元測試（review-pr15-r2.test.js）證明。
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readRosterForBatch } from '../../web/src/data/workspace.js';
import { USERS, dbAs, loadSeed, setupEnv, writeRaw } from '../rules/helpers.js';

const W = 'WS-SC01';
const CID = 'CLASS-606-SC01';
let env;
before(async () => { env = await setupEnv('data-review-pr15-r2'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });
const db = () => dbAs(env, USERS.sc01);

async function addStudent(id, name, seatNo, status = 'active', { withStudent = true } = {}) {
  const t = new Date();
  if (withStudent) await writeRaw(env, `workspaces/${W}/students/${id}`, { studentId: id, workspaceId: W, displayName: name, studentNumber: null, status: 'active', createdAt: t, createdBy: 'x', version: 1, lastOperationId: 'x', updatedAt: t, updatedBy: 'x' });
  await writeRaw(env, `workspaces/${W}/enrollments/E-${id}`, { enrollmentId: `E-${id}`, workspaceId: W, classId: CID, studentId: id, seatNo, status, validFrom: t, validToExclusive: null, version: 1, createdBy: 'x', lastOperationId: 'x', updatedAt: t, updatedBy: 'x' });
}

describe('REV-044-R2：多段讀取在每一段開始前檢查來源', () => {
  it('第一段（名冊版本）完成後來源失效：後面的查詢不發出（實際讀取只有 1），以 SESSION_CLOSED 失敗', async () => {
    const reads = [];
    let ok = true;
    const hooks = { countReads: (kind, n) => { reads.push([kind, n]); ok = false; } }; // 第一段讀完就失效
    await assert.rejects(readRosterForBatch(db(), W, CID, ['N1'], ['測試甲'], { hooks, alive: () => ok }), (e) => e.code === 'SESSION_CLOSED');
    assert.deepEqual(reads, [['rosterBatch', 1]]);
  });

  it('來源一直有效：照常讀完', async () => {
    const r = await readRosterForBatch(db(), W, CID, [], ['測試甲'], { alive: () => true });
    assert.ok(Number.isInteger(r.version));
  });
});

describe('姓名比對方案 B：每批送出前的伺服器讀取以比對規則找同名候選', () => {
  it('伺服器存「王小明（測試）」（全形括號），這一批是「王小明(測試)」：列為候選；停用的也列；結束的不列', async () => {
    await addStudent('S-R2-1', '王小明（測試）', 41);
    await addStudent('S-R2-2', ' 王小明(測試)', 42, 'inactive');
    await addStudent('S-R2-3', '王小明(測試)', 43, 'ended');
    await addStudent('S-R2-4', '王小明（甲）', 44);
    const r = await readRosterForBatch(db(), W, CID, [], ['王小明(測試)']);
    assert.deepEqual(r.named.map((x) => [x.studentId, x.status, x.displayName]).sort(), [['S-R2-1', 'active', '王小明（測試）'], ['S-R2-2', 'inactive', ' 王小明(測試)']]);
  });

  it('本班的在籍找不到學生資料：fail closed（不當成沒有同名候選）', async () => {
    await addStudent('S-R2-missing', '王小明（測試）', 45, 'active', { withStudent: false });
    await assert.rejects(readRosterForBatch(db(), W, CID, [], ['王小明(測試)']));
  });

  it('這一批沒有需要辨識姓名的列：不讀學生資料（只讀版本與在籍中的座號）', async () => {
    const reads = {};
    const hooks = { countReads: (kind, n) => { reads[kind] = (reads[kind] ?? 0) + n; } };
    await readRosterForBatch(db(), W, CID, [], [], { hooks });
    assert.equal(reads['rosterBatch.names'] ?? 0, 0);
  });
});
