// 資料層的讀取（M2 只提供受控寫入需要的部分；頁面讀取在 M3／M4 加入）。
//
// 作為檢查依據的讀取一律向伺服器讀取（REV-014）：getDocFromServer／getDocsFromServer，
// 並拒絕 fromCache 或帶本機待寫入的快照。離線或權限被拒時丟出例外，不回傳快取。
//
// 注意（ARCHITECTURE §6.1 已知 SDK 行為）：同一個 Firestore 實例讀取某文件被拒後，權限改變再讀仍被拒。
// 所以不要在權限確定前讀取之後才會開放的文件（例如第一次登入前不讀 workspaces/ws_{uid}）。
import { collection, doc, getDocFromServer, getDocsFromServer, query, where } from 'firebase/firestore';
import { DataError, DataErrorCode } from './errors.js';
import { rosterPath } from './paths.js';
import { serverSnapshotData } from './submit.js';

/**
 * 最新名冊：meta/roster 版本＋在籍（active）清單，都來自伺服器。
 * 讀取順序是「先版本、後清單」：之後送出的批次以這個版本為 expectedVersion，
 * 所以版本讀取之後名冊的任何修改都會讓該批得到版本衝突；清單一定包含這個版本以前的全部在籍
 * （可能多看到更新的在籍，只會讓座號檢查更嚴格）。
 */
export async function readRoster(db, workspaceId, classId) {
  const meta = serverSnapshotData(await getDocFromServer(doc(db, rosterPath(workspaceId, classId))));
  const snap = await getDocsFromServer(query(
    collection(db, `workspaces/${workspaceId}/enrollments`),
    where('classId', '==', classId),
    where('status', '==', 'active'),
  ));
  if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) {
    throw new DataError(DataErrorCode.STALE_READ, '讀到的不是伺服器的最新名冊');
  }
  return {
    version: meta ? meta.version : 0,
    active: snap.docs.map((d) => {
      const e = d.data();
      return { enrollmentId: e.enrollmentId, studentId: e.studentId, seatNo: e.seatNo };
    }),
  };
}
