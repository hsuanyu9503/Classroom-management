// 多格課表的逐筆受控寫入（HANDOFF §4.1 REV-012；D-41 每格一份文件）。不依賴 Firebase SDK。
// 每一格一個獨立命令，在確認時凍結（expectedVersion 取自畫面上讀到的版本）；格子彼此獨立，失敗不阻擋其他格。
import { timetableSlotSet } from './commands.js';

/**
 * @param {{ actor, workspaceId, termId, edits: { slotKey, classId, subject, status, expectedVersion }[] }} input
 * @returns {{ key: string, command: object }[]} createSequence 的 steps（stopOnFailure: false）
 */
export function planSlotEdits({ actor, workspaceId, termId, edits }) {
  const keys = new Set();
  return edits.map((e) => {
    if (keys.has(e.slotKey)) throw new Error(`同一格不能在一次編輯中出現兩次：${e.slotKey}`);
    keys.add(e.slotKey);
    return {
      key: e.slotKey,
      command: timetableSlotSet({
        actor, workspaceId, termId, slotKey: e.slotKey, classId: e.classId ?? null, subject: e.subject ?? null,
        status: e.status ?? 'active', expectedVersion: e.expectedVersion,
      }),
    };
  });
}
