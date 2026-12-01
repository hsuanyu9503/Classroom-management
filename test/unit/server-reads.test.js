// REV-014：確認用的讀取只用伺服器內容（以 module mock 取代 firebase/firestore）。
// mock 只提供 *FromServer 讀取函式：資料層若改用 getDoc／getDocs，匯入時就會失敗。
import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';

const snap = (data, metadata = {}) => ({
  exists: () => data !== null,
  data: () => data,
  metadata: { fromCache: false, hasPendingWrites: false, ...metadata },
});
const behavior = { doc: () => snap(null), docs: () => ({ docs: [], metadata: { fromCache: false, hasPendingWrites: false } }) };

mock.module('firebase/firestore', {
  namedExports: {
    collection: (...a) => ({ a }), doc: (_db, path) => ({ path }), query: (...a) => ({ a }), where: (...a) => ({ a }),
    getDocFromServer: async (ref) => behavior.doc(ref),
    getDocsFromServer: async () => behavior.docs(),
    runTransaction: async () => { throw Object.assign(new Error('not used'), { code: 'internal' }); },
    serverTimestamp: () => null,
  },
});

const { readRoster } = await import('../../web/src/data/reads.js');
const { queryReceipt, serverSnapshotData } = await import('../../web/src/data/submit.js');
const C = await import('../../web/src/data/commands.js');
const { SubmitStatus, DataErrorCode } = await import('../../web/src/data/errors.js');

const actor = { uid: 'u1', email: 'u1@example.test' };
const cmd = C.classArchive({ actor, workspaceId: 'w', classId: 'c', expectedVersion: 1 });

describe('serverSnapshotData', () => {
  it('fromCache 或 hasPendingWrites 的快照：丟出 STALE_READ', () => {
    for (const m of [{ fromCache: true }, { hasPendingWrites: true }]) {
      assert.throws(() => serverSnapshotData(snap({ v: 1 }, m)), (e) => e.code === DataErrorCode.STALE_READ);
      assert.throws(() => serverSnapshotData(snap(null, m)), (e) => e.code === DataErrorCode.STALE_READ);
    }
    assert.deepEqual(serverSnapshotData(snap({ v: 1 })), { v: 1 });
    assert.equal(serverSnapshotData(snap(null)), null);
  });
});

describe('readRoster 只接受伺服器內容', () => {
  it('在籍清單來自快取或有本機待寫入：拒絕', async () => {
    behavior.doc = () => snap({ version: 3 });
    for (const m of [{ fromCache: true }, { hasPendingWrites: true }]) {
      behavior.docs = () => ({ docs: [], metadata: { fromCache: false, hasPendingWrites: false, ...m } });
      await assert.rejects(readRoster({}, 'w', 'c'), (e) => e.code === DataErrorCode.STALE_READ);
    }
  });
  it('名冊版本來自快取：拒絕', async () => {
    behavior.doc = () => snap({ version: 3 }, { fromCache: true });
    behavior.docs = () => ({ docs: [], metadata: { fromCache: false, hasPendingWrites: false } });
    await assert.rejects(readRoster({}, 'w', 'c'), (e) => e.code === DataErrorCode.STALE_READ);
  });
  it('伺服器內容：正常回傳', async () => {
    behavior.doc = () => snap({ version: 3 });
    behavior.docs = () => ({ docs: [{ data: () => ({ enrollmentId: 'E1', studentId: 'S1', seatNo: 1 }) }], metadata: { fromCache: false, hasPendingWrites: false } });
    assert.deepEqual(await readRoster({}, 'w', 'c'), { version: 3, active: [{ enrollmentId: 'E1', studentId: 'S1', seatNo: 1 }] });
  });
});

describe('queryReceipt 只接受伺服器內容', () => {
  it('快取中的「不存在」：不得回報 not-found → 結果尚未確認（STALE_READ）', async () => {
    behavior.doc = () => snap(null, { fromCache: true });
    const q = await queryReceipt({}, cmd);
    assert.equal(q.status, SubmitStatus.UNKNOWN);
    assert.equal(q.code, DataErrorCode.STALE_READ);
  });
  it('伺服器確認不存在：not-found', async () => {
    behavior.doc = () => snap(null);
    assert.equal((await queryReceipt({}, cmd)).code, 'not-found');
  });
});
