// PR #15 第 2 輪複驗（REV-044-R2、REV-045-R2、姓名比對方案 B）的單元測試。先在 Reviewed Head 616df21 上執行（修正前），再修正。
// 全部是虛構資料。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Phase } from '../../web/src/app/session.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import * as Roster from '../../web/src/data/roster.js';
import * as Parse from '../../web/src/data/roster-parse.js';
import { A, B, harness, tick, until } from './support/session-harness.js';

const { RosterIssue, planRosterImport, rosterBatchFreezer, rosterSteps } = Roster;
const wsOf = (u) => `ws_${u.uid}`;
async function readyAs(h, u) {
  h.emit(u);
  await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user?.uid === u.uid);
}
const settled = (entry) => until(() => entry.op.getState().phase === 'ready');
const start = (h, u, p, readRoster) => h.session.startSequence('roster', '匯入', rosterSteps(p), {
  origin: h.session.origin(), scope: { principalId: u.uid, workspaceId: wsOf(u) }, stopOnFailure: true, abandonable: true,
  freeze: rosterBatchFreezer({ actor: { uid: u.uid, email: u.email }, workspaceId: wsOf(u), classId: 'C1', source: 'import', readRoster }),
});
const rows = (n) => Array.from({ length: n }, (_, k) => ({ seatNo: k + 1, displayName: `生${k + 1}（虛構）`, studentNumber: `N${k + 1}` }));
const empty = () => ({ version: 0, active: [], numbers: [], named: [] });
/** 名稱比對函式（修正前不存在：個別測試失敗，不讓整個檔案無法載入） */
const norm = async (s) => (await import('../../web/src/data/names.js')).normalizeNameForMatch(s);
/** 依計畫的 pending 逐列做決定（綁定當下的候選人；REV-045-R2）。choices：{ index: 'same'|'different' } */
function decide(input, choices, base = {}) {
  let decisions = { ...base };
  for (let guard = 0; guard < 20; guard++) {
    const p = planRosterImport({ ...input, decisions });
    const next = p.pending.find((x) => choices[x.index] && !(x.index in decisions && !x.stale));
    if (!next) return { plan: p, decisions };
    decisions = { ...decisions, [next.index]: Roster.bindDecision(next, choices[next.index]) };
  }
  throw new Error('decide 沒有收斂');
}

describe('REV-044-R2：來源失效後不得開始新的讀取', () => {
  it('ctx.read 排入 microtask 之後、fn 開始之前換成 B：讀取回呼 0 次、沒有凍結、沒有 submit／query', async () => {
    const h = harness();
    await readyAs(h, A);
    const calls = [];
    const p = planRosterImport({ rows: rows(5), existing: [] });
    const { entry } = start(h, A, p, (step, ctx) => {
      const r = ctx.read((db) => { calls.push(db.id); return empty(); });
      h.emit(B); // 同步觸發：A 立即隔離（fn 還沒開始）
      return r;
    });
    await settled(entry);
    for (let i = 0; i < 5; i++) await tick();
    assert.deepEqual(calls, []);
    assert.deepEqual(entry.op.getState().snapshot.steps.map((x) => [x.status, x.code]), [['not_sent', 'SESSION_CLOSED'], ['pending', null]]);
    assert.equal(entry.op.getState().snapshot.steps[0].command, null);
    assert.deepEqual(h.io(), []);
  });

  it('fn 取得 alive()：多段讀取在下一段開始前檢查，來源失效後回傳 false', async () => {
    const h = harness();
    await readyAs(h, A);
    const seen = [];
    let release;
    const p = planRosterImport({ rows: rows(1), existing: [] });
    const { entry } = start(h, A, p, (step, ctx) => ctx.read(async (db, hooks, alive) => {
      seen.push(typeof alive === 'function' ? alive() : 'no-alive');
      await new Promise((r) => { release = r; });
      seen.push(typeof alive === 'function' ? alive() : 'no-alive');
      return empty();
    }));
    await until(() => seen.length === 1);
    h.emit(B);
    await tick();
    release();
    await settled(entry);
    assert.deepEqual(seen, [true, false]);
    assert.deepEqual(h.io(), []);
  });

  it('同帳號重新登入（合法重新綁定）：以新的 db 讀取並送出；已凍結的 operationId 不變、不重送', async () => {
    const h = harness({ plan: { 'roster.add': [{ status: SubmitStatus.COMPLETED, receipt: { currentVersion: 1 } }, { status: SubmitStatus.UNKNOWN, code: 'unavailable' }] } });
    await readyAs(h, A);
    const reads = [];
    const p = planRosterImport({ rows: rows(9), existing: [] });
    const { entry } = start(h, A, p, (step, ctx) => ctx.read(async (db, hooks, alive) => { reads.push(`${step.key}@${db.id}:${alive()}`); return empty(); }));
    await settled(entry);
    const ids = entry.op.getState().snapshot.steps.slice(0, 2).map((x) => x.command.operationId);
    h.emit(null);
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT);
    await readyAs(h, A);
    await entry.run();
    assert.deepEqual(reads, ['batch-1@1:true', 'batch-2@1:true', 'batch-3@2:true']);
    assert.deepEqual(entry.op.getState().snapshot.steps.slice(0, 2).map((x) => x.command.operationId), ids);
    assert.deepEqual(h.io().filter((x) => x.startsWith('submit')), ['submit:1:roster.add', 'submit:1:roster.add', 'submit:2:roster.add']);
  });
});

describe('姓名比對（負責人方案 B）：比對用的正規化與儲存的姓名分開', () => {
  it('驗收矩陣', async () => {
    const same = async (a, b) => (await norm(a)) === (await norm(b));
    assert.equal(await same('王小明', '  王小明 '), true);
    assert.equal(await same('王小明（測試）', '王小明(測試)'), true);
    assert.equal(await same('Ａ小明', 'A小明'), true);
    assert.equal(await same('王小明', '王小民'), false);
    assert.equal(await same('張小明', '张小明'), false); // 不做簡繁轉換
    assert.equal(await same('王小明', '王小明（甲）'), false); // 不刪除有效的標點與文字
    assert.equal(await same('王小明', '王 小明'), false); // 不移除內部空白
    assert.equal(await same('王　小明', '王 小明'), true); // 全形空白＝半形空白（比對）
    assert.equal(await same('é', 'é'), true); // NFC：等價的組合字元
    assert.equal(await same('ｱ', 'ア'), false); // 不做 NFKC（半形片假名不轉換）
    assert.equal(await same('①', '1'), false); // 不做 NFKC（圈號數字不轉換）
  });

  it('解析保留姓名的原始文字（只去除前後空白）；座號與學號仍半形化', () => {
    const r = Parse.toRosterRows([['１', ' 王小明（測試） ', 'Ａ１２３']], { hasHeader: false, seat: 0, name: 1, number: 2 });
    assert.deepEqual(r.rows.map((x) => [x.seatNo, x.displayName, x.studentNumber]), [[1, '王小明（測試）', 'A123']]);
  });

  it('計畫：手動新增的「王小明（測試）」與匯入的「王小明(測試)」＝同名候選（需要決定）；新增時保留來源文字', () => {
    const existing = [{ studentId: 'S-1', seatNo: 9, displayName: '王小明（測試）', status: 'active' }];
    const p = planRosterImport({ rows: [{ seatNo: 1, displayName: '王小明(測試)', studentNumber: null }], existing });
    assert.deepEqual(p.pending.map((x) => [x.index, x.candidates.map((c) => c.studentId)]), [[0, ['S-1']]]);
    const { plan } = decide({ rows: [{ seatNo: 1, displayName: '王小明(測試)', studentNumber: null }], existing }, { 0: 'different' });
    assert.equal(plan.items[0].displayName, '王小明(測試)');
  });

  it('同一份來源中正規化後同名的列：後一列需要決定', () => {
    const p = planRosterImport({ rows: [{ seatNo: 1, displayName: 'Ａ小明', studentNumber: null }, { seatNo: 2, displayName: 'A小明', studentNumber: null }], existing: [] });
    assert.deepEqual(p.pending.map((x) => x.index), [1]);
  });

  it('不同的姓名（含簡繁、內部空白、多出的文字）：不是候選', () => {
    const existing = [{ studentId: 'S-1', seatNo: 9, displayName: '張小明', status: 'active' }];
    for (const n of ['张小明', '張 小明', '張小明（甲）', '張小民']) {
      assert.deepEqual(planRosterImport({ rows: [{ seatNo: 1, displayName: n, studentNumber: null }], existing }).pending, [], n);
    }
  });

  it('有學號的列仍以學號辨識（D-44），不因正規化同名而詢問', () => {
    const existing = [{ studentId: 'S-1', seatNo: 9, displayName: '王小明（測試）', status: 'active' }];
    const p = planRosterImport({ rows: [{ seatNo: 1, displayName: '王小明(測試)', studentNumber: 'Z1' }], existing });
    assert.deepEqual([p.pending.length, p.items.length], [0, 1]);
  });

  it('每批送出前：伺服器上存的是不同寫法、正規化相同的同名學生＝候選人改變（IDENTITY_CHANGED）', async () => {
    const p = planRosterImport({ rows: [{ seatNo: 1, displayName: '王小明(測試)', studentNumber: null }], existing: [] });
    const f = rosterBatchFreezer({ actor: { uid: 'u' }, workspaceId: 'w', classId: 'C1', source: 'import',
      readRoster: async () => ({ version: 1, active: [], numbers: [], named: [{ studentId: 'S-x', seatNo: 7, status: 'active', displayName: '王小明（測試）' }] }) });
    const r = await f(rosterSteps(p)[0]);
    assert.deepEqual([r.status, r.code], [SubmitStatus.CONFLICT, RosterIssue.IDENTITY_CHANGED]);
  });
});

describe('REV-045-R2：老師的決定綁定確認時的候選人', () => {
  const existing = [{ studentId: 'S-existing', seatNo: 9, displayName: '測試甲', status: 'active' }];
  const src = [{ seatNo: 1, displayName: '測試甲', studentNumber: null }, { seatNo: 2, displayName: '測試甲', studentNumber: null }];
  it('審查反例：第 1 列 same、第 2 列 different → 第 1 列改成 different → 第 2 列的候選人增加，原決定失效（需要重新確認），不能形成批次', () => {
    const first = decide({ rows: src, existing }, { 0: 'same', 1: 'different' });
    assert.equal(first.plan.pending.length, 0);
    assert.deepEqual(first.plan.items.map((x) => x.seatNo), [2]);
    // 第 1 列改成 different（以第 1 列當下的候選人重新綁定）
    const p0 = planRosterImport({ rows: src, existing, decisions: { 1: first.decisions[1] } }).pending.find((x) => x.index === 0);
    const changed = { ...first.decisions, 0: Roster.bindDecision(p0, 'different') };
    const p = planRosterImport({ rows: src, existing, decisions: changed });
    assert.deepEqual(p.pending.map((x) => [x.index, x.stale === true]), [[1, true]]);
    assert.deepEqual(p.batches, []);
    // 重新確認後可以送出
    const again = { ...changed, 1: Roster.bindDecision(p.pending[0], 'different') };
    const ok = planRosterImport({ rows: src, existing, decisions: again });
    assert.deepEqual([ok.pending.length, ok.items.length, ok.batches.length], [0, 2, 1]);
  });

  it('行為反例（只用修正前就有的輸入）：同一組決定在第 1 列改變後仍形成批次＝錯誤；修正後不能形成批次', () => {
    // 修正前的 API：決定以列索引記錄文字。第 1 列 same、第 2 列 different 之後，第 1 列改成 different
    const p = planRosterImport({ rows: src, existing, decisions: { 0: 'different', 1: 'different' } });
    assert.deepEqual(p.batches, []); // 第 2 列沒有針對新的候選人（第 1 列）重新確認
  });

  it('前列 different → same：後列的候選人減少，原決定失效', () => {
    const first = decide({ rows: src, existing }, { 0: 'different', 1: 'different' });
    assert.equal(first.plan.items.length, 2);
    const p0 = planRosterImport({ rows: src, existing, decisions: { 1: first.decisions[1] } }).pending.find((x) => x.index === 0);
    const p = planRosterImport({ rows: src, existing, decisions: { ...first.decisions, 0: Roster.bindDecision(p0, 'same') } });
    assert.deepEqual(p.pending.map((x) => [x.index, x.stale === true]), [[1, true]]);
  });

  it('不再需要決定的列（候選人消失）：原決定不使用、照常新增', () => {
    const solo = [{ seatNo: 1, displayName: '測試乙', studentNumber: null }, { seatNo: 2, displayName: '測試乙', studentNumber: null }];
    const first = decide({ rows: solo, existing: [] }, { 1: 'different' }); // 第 2 列的候選人＝第 1 列
    // 第 1 列改為錯誤（座號空白）→ 不再是新增，第 2 列沒有候選人
    const broken = [{ seatNo: Number.NaN, displayName: '測試乙', studentNumber: null }, solo[1]];
    const p = planRosterImport({ rows: broken, existing: [], decisions: first.decisions });
    assert.deepEqual(p.pending, []);
    assert.equal(p.errors[0].code, RosterIssue.INVALID_SEAT);
  });

  it('三列同名的連鎖變化：改變第 1 列，第 2、3 列的決定都失效；不同姓名的列保留', () => {
    const three = [...src, { seatNo: 3, displayName: '測試甲', studentNumber: null }, { seatNo: 4, displayName: '測試丙', studentNumber: null }];
    const ex = [...existing, { studentId: 'S-c', seatNo: 8, displayName: '測試丙', status: 'active' }];
    const first = decide({ rows: three, existing: ex }, { 0: 'same', 1: 'different', 2: 'different', 3: 'different' });
    assert.equal(first.plan.pending.length, 0);
    const p0 = planRosterImport({ rows: three, existing: ex, decisions: { 3: first.decisions[3] } }).pending.find((x) => x.index === 0);
    const p = planRosterImport({ rows: three, existing: ex, decisions: { ...first.decisions, 0: Roster.bindDecision(p0, 'different') } });
    // 第 2 列：候選人多了第 1 列；第 3 列：候選人從「既有＋第 2 列」變成「既有＋第 1 列」（第 2 列尚未決定）→ 都失效
    assert.deepEqual(p.pending.map((x) => [x.index, x.stale === true]).sort(), [[1, true], [2, true]]);
    assert.ok(!p.pending.some((x) => x.index === 3)); // 不同姓名的列保留決定
  });

  it('決定的簽章只用來源列與既有學生的穩定識別（不用每次預覽產生的 UUID）：重新規劃仍有效', () => {
    const first = decide({ rows: src, existing }, { 0: 'same', 1: 'different' });
    const p = planRosterImport({ rows: src, existing, decisions: first.decisions, idFactory: (x) => `${x}-other-${Math.random()}` });
    assert.equal(p.pending.length, 0);
  });

  it('沒有綁定候選人的決定（純文字）不被接受', () => {
    const p = planRosterImport({ rows: [src[0]], existing, decisions: { 0: 'different' } });
    assert.deepEqual(p.pending.map((x) => x.index), [0]);
  });

  it('既有學生的狀態或座號改變（例如預覽資料更新）：決定失效', () => {
    const first = decide({ rows: [src[0]], existing }, { 0: 'different' });
    const p = planRosterImport({ rows: [src[0]], existing: [{ ...existing[0], status: 'inactive' }], decisions: first.decisions });
    assert.deepEqual(p.pending.map((x) => [x.index, x.stale === true]), [[0, true]]);
  });
});

describe('REV-045-R2 × 姓名比對：寫法不同、比對相同的來源列', () => {
  const src = [{ seatNo: 1, displayName: 'Ａ同學', studentNumber: null }, { seatNo: 2, displayName: 'A同學 ', studentNumber: null }];
  const existing = [{ studentId: 'S-a', seatNo: 9, displayName: 'A同學', status: 'active' }];
  it('第 1 列的選擇改變 → 第 2 列（不同寫法）的決定失效；重新確認後兩列都保留各自的原始文字；同一批送出前的辨識通過', async () => {
    const first = decide({ rows: src, existing }, { 0: 'same', 1: 'different' });
    assert.deepEqual(first.plan.items.map((x) => x.displayName), ['A同學']);
    const p0 = planRosterImport({ rows: src, existing, decisions: { 1: first.decisions[1] } }).pending.find((x) => x.index === 0);
    const changed = { ...first.decisions, 0: Roster.bindDecision(p0, 'different') };
    const p = planRosterImport({ rows: src, existing, decisions: changed });
    assert.deepEqual(p.pending.map((x) => [x.index, x.stale]), [[1, true]]);
    const ok = planRosterImport({ rows: src, existing, decisions: { ...changed, 1: Roster.bindDecision(p.pending[0], 'different') } });
    assert.deepEqual(ok.items.map((x) => x.displayName), ['Ａ同學', 'A同學']);
    const f = rosterBatchFreezer({ actor: { uid: 'u' }, workspaceId: 'w', classId: 'C1', source: 'paste',
      readRoster: async () => ({ version: 1, active: [{ seatNo: 9, studentId: 'S-a' }], numbers: [], named: [{ studentId: 'S-a', seatNo: 9, status: 'active', displayName: 'A同學' }] }) });
    const r = await f(rosterSteps(ok)[0]);
    assert.ok(r.command, r.code);
    assert.deepEqual(r.command.intent.items.map((x) => x.displayName), ['Ａ同學', 'A同學']); // 寫入的是原始文字
  });
});
