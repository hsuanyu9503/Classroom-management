// M3 帳號確認與頁面讀取（web/src/data/account.js）。以 module mock 取代 firebase/firestore。
import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';

const docs = new Map();
const deny = new Set();
let fromCache = false;
const fsErr = (code) => Object.assign(new Error(code), { code });
const snap = (data) => ({ exists: () => data !== undefined, data: () => data, metadata: { fromCache, hasPendingWrites: false } });
const reads = [];

mock.module('firebase/firestore', {
  namedExports: {
    doc: (_db, path) => ({ path }),
    collection: (_db, path) => ({ path }),
    query: (...a) => a, where: (...a) => a,
    runTransaction: async () => { throw new Error('不應使用交易'); },
    serverTimestamp: () => 'TS',
    getDocFromServer: async (ref) => {
      reads.push(ref.path);
      if ([...deny].some((p) => ref.path.startsWith(p))) throw fsErr('permission-denied');
      return snap(docs.get(ref.path));
    },
    getDocsFromServer: async (ref) => {
      reads.push(ref.path);
      if ([...deny].some((p) => ref.path.startsWith(p))) throw fsErr('permission-denied');
      const items = [...docs].filter(([p]) => p.startsWith(`${ref.path}/`) && !p.slice(ref.path.length + 1).includes('/'));
      return { docs: items.map(([, d]) => ({ data: () => d })), metadata: { fromCache, hasPendingWrites: false } };
    },
  },
});

const { AccessKind, ReadFailure, checkAccess, listClasses, readClass } = await import('../../web/src/data/account.js');

const user = (extra = {}) => ({ uid: 'u1', email: 'U1@Example.test', emailVerified: true, providerIds: ['google.com'], ...extra });

beforeEach(() => { docs.clear(); deny.clear(); fromCache = false; reads.length = 0; });

describe('checkAccess（A3、A4）', () => {
  it('email 未驗證或不是 Google 登入：尚未開通，不讀任何文件', async () => {
    assert.equal((await checkAccess({}, user({ emailVerified: false }))).kind, AccessKind.NOT_ACTIVATED);
    assert.equal((await checkAccess({}, user({ providerIds: ['password'] }))).kind, AccessKind.NOT_ACTIVATED);
    assert.deepEqual(reads, []);
  });

  it('不在白名單或已撤銷：尚未開通；不讀 principal', async () => {
    assert.equal((await checkAccess({}, user())).reason, 'not-listed');
    assert.deepEqual(reads, ['allowlist/u1@example.test']); // 以小寫 email 讀自己的白名單項目
    docs.set('allowlist/u1@example.test', { status: 'revoked' });
    assert.equal((await checkAccess({}, user())).reason, 'revoked');
  });

  it('白名單內、沒有 principal：第一次登入；停用：DISABLED；正常：READY＋個人空間', async () => {
    docs.set('allowlist/u1@example.test', { status: 'active' });
    assert.equal((await checkAccess({}, user())).kind, AccessKind.NEEDS_BOOTSTRAP);
    docs.set('principals/u1', { status: 'disabled', homeWorkspaceId: 'ws_u1' });
    assert.equal((await checkAccess({}, user())).kind, AccessKind.DISABLED);
    docs.set('principals/u1', { status: 'active', homeWorkspaceId: 'ws_u1', displayName: 'U', email: 'U1@Example.test' });
    const r = await checkAccess({}, user());
    assert.equal(r.kind, AccessKind.READY);
    assert.equal(r.workspaceId, 'ws_u1');
  });

  it('讀取失敗：丟出 ReadError（額度用完＝quota、快取＝offline），不當成不存在', async () => {
    await assert.rejects(checkAccess({}, user(), { hooks: { beforeRead() { throw fsErr('resource-exhausted'); } } }), (e) => e.failure === ReadFailure.QUOTA);
    fromCache = true;
    await assert.rejects(checkAccess({}, user()), (e) => e.failure === ReadFailure.OFFLINE);
  });
});

describe('readClass（E1：沒有權限與不存在相同）', () => {
  it('不存在與沒有權限回傳完全相同的結果', async () => {
    docs.set('workspaces/w1/classes/c1', { classId: 'c1', name: 'A', termId: '115-1', teachingRole: 'homeroom_teacher', status: 'active' });
    deny.add('workspaces/other/');
    const notFound = await readClass({}, 'w1', 'nope');
    const denied = await readClass({}, 'other', 'c1');
    assert.deepEqual(notFound, { kind: 'inaccessible' });
    assert.deepEqual(denied, notFound);
    assert.equal((await readClass({}, 'w1', 'c1')).class.name, 'A');
  });

  it('其他讀取失敗（離線、額度）不是無法存取：丟出 ReadError', async () => {
    await assert.rejects(readClass({}, 'w1', 'c1', { hooks: { beforeRead() { throw fsErr('unavailable'); } } }), (e) => e.failure === ReadFailure.OFFLINE);
  });
});

describe('listClasses', () => {
  it('只列自己空間的班級，依名稱排序；只帶畫面需要的欄位', async () => {
    docs.set('workspaces/w1/classes/b', { classId: 'b', name: '702', termId: '115-1', teachingRole: 'subject_teacher', subject: '英語', status: 'active', version: 3 });
    docs.set('workspaces/w1/classes/a', { classId: 'a', name: '701', termId: '115-1', teachingRole: 'homeroom_teacher', status: 'archived' });
    docs.set('workspaces/w1/classes/a/meta/roster', { version: 1 });
    const r = await listClasses({}, 'w1');
    assert.deepEqual(r.map((c) => c.classId), ['a', 'b']);
    assert.deepEqual(Object.keys(r[1]).sort(), ['classId', 'name', 'status', 'subject', 'teachingRole', 'termId']);
  });
});
