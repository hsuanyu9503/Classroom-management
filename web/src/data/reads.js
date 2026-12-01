// 資料層的讀取（M2 只提供受控寫入需要的部分；頁面讀取在 M3／M4 加入）。
// 注意（ARCHITECTURE §6.1 已知 SDK 行為）：同一個 Firestore 實例讀取某文件被拒後，權限改變再讀仍被拒。
// 所以不要在權限確定前讀取之後才會開放的文件（例如第一次登入前不讀 workspaces/ws_{uid}）。
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { rosterPath } from './paths.js';

/** 最新名冊：meta/roster 版本＋在籍（active）清單 */
export async function readRoster(db, workspaceId, classId) {
  const meta = await getDoc(doc(db, rosterPath(workspaceId, classId)));
  const snap = await getDocs(query(
    collection(db, `workspaces/${workspaceId}/enrollments`),
    where('classId', '==', classId),
    where('status', '==', 'active'),
  ));
  return {
    version: meta.exists() ? meta.data().version : 0,
    active: snap.docs.map((d) => {
      const e = d.data();
      return { enrollmentId: e.enrollmentId, studentId: e.studentId, seatNo: e.seatNo };
    }),
  };
}
