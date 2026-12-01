// 受控寫入樣板（docs/ARCHITECTURE.md §6、§6.1）：目標＋revision＋receipt＋event＋audit（＋附帶文件）。
// 不依賴 Firebase SDK：時間戳記以 TS 佔位符表示，送出前由 submit.js 換成 serverTimestamp()。
import { DataError, DataErrorCode } from './errors.js';
import { apply } from './commands.js';
import { auditPath, eventPath, receiptPath } from './paths.js';
import { TS, changedFields, deepEqual } from './values.js';

// 收據中與命令比對的欄位（ARCHITECTURE §6 網頁端流程第 1 步；HANDOFF §4.1 M2 Gate「完整命令比對」）
export const RECEIPT_COMMAND_FIELDS = Object.freeze([
  'principalId', 'workspaceId', 'classId', 'commandType', 'targetType', 'targetId', 'expectedVersion', 'intent',
]);

/**
 * 比對已存在的收據與凍結命令。
 * @returns {{ same: boolean, differences: string[] }}
 */
export function compareReceipt(receipt, cmd) {
  const differences = RECEIPT_COMMAND_FIELDS.filter((k) => !deepEqual(receipt?.[k], cmd[k]));
  if (receipt?.status !== 'committed') differences.push('status');
  if (receipt?.operationId !== cmd.operationId) differences.push('operationId');
  return { same: differences.length === 0, differences };
}

export function assertSameCommand(receipt, cmd) {
  const { same, differences } = compareReceipt(receipt, cmd);
  if (!same) {
    throw new DataError(DataErrorCode.OPERATION_REUSE_MISMATCH, '同一個操作編號已用於不同的命令', { differences });
  }
}

/**
 * 依交易中讀到的目標版本組出全部寫入。
 * @param {object} cmd 凍結的命令
 * @param {{ before: object|null, reads?: Record<string, object|null> }} state
 * @returns {{ path: string, data: object }[]}
 */
export function buildWrites(cmd, { before, reads = {} }) {
  const currentVersion = before ? before.version : 0;
  if (currentVersion !== cmd.expectedVersion) {
    throw new DataError(DataErrorCode.VERSION_CONFLICT, '內容已不是最新', { expectedVersion: cmd.expectedVersion, currentVersion });
  }
  const newVersion = cmd.expectedVersion + 1;
  const applied = apply(cmd, { before, reads });
  const target = { ...applied.target, version: newVersion, lastOperationId: cmd.operationId, updatedAt: TS, updatedBy: cmd.principalId };
  const w = cmd.workspaceId;
  const op = cmd.operationId;

  return [
    { path: cmd.targetPath, data: target },
    {
      path: `${cmd.targetPath}/revisions/${newVersion}`,
      data: {
        revisionNo: newVersion,
        previousVersion: cmd.expectedVersion,
        newVersion,
        operationId: op,
        principalId: cmd.principalId,
        changedFields: before ? changedFields(before, target) : [],
        before: before ?? null,
        after: target,
        committedAt: TS,
      },
    },
    {
      path: receiptPath(w, op),
      data: {
        operationId: op,
        principalId: cmd.principalId,
        workspaceId: w,
        classId: cmd.classId,
        commandType: cmd.commandType,
        targetType: cmd.targetType,
        targetId: cmd.targetId,
        expectedVersion: cmd.expectedVersion,
        intent: cmd.intent,
        status: 'committed',
        previousVersion: cmd.expectedVersion,
        currentVersion: newVersion,
        committedAt: TS,
      },
    },
    {
      path: eventPath(w, op),
      data: {
        operationId: op, workspaceId: w, classId: cmd.classId, eventType: cmd.commandType, sourceType: cmd.targetType,
        sourceId: cmd.targetId, sourceVersion: newVersion, occurredAt: TS,
      },
    },
    {
      path: auditPath(w, op),
      data: {
        operationId: op, workspaceId: w, classId: cmd.classId, principalId: cmd.principalId, action: cmd.commandType,
        resourceRef: cmd.targetId, decision: 'allow', at: TS,
      },
    },
    ...applied.extra,
  ];
}
