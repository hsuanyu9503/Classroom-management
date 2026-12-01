// Firestore 路徑（docs/ARCHITECTURE.md §4）。不依賴 Firebase SDK。
export const allowlistPath = (email) => `allowlist/${email}`;
export const principalPath = (uid) => `principals/${uid}`;
export const workspacePath = (w) => `workspaces/${w}`;
export const classPath = (w, c) => `workspaces/${w}/classes/${c}`;
export const rosterPath = (w, c) => `workspaces/${w}/classes/${c}/meta/roster`;
export const studentPath = (w, s) => `workspaces/${w}/students/${s}`;
export const enrollmentPath = (w, e) => `workspaces/${w}/enrollments/${e}`;
export const schedulePath = (w) => `workspaces/${w}/settings/schedule`;
export const slotPath = (w, termId, key) => `workspaces/${w}/timetables/${termId}/slots/${key}`;
export const changePath = (w, date, period) => `workspaces/${w}/timetableChanges/${date}/periods/${period}`;
export const termsPath = (w) => `workspaces/${w}/settings/terms`; // D-42
export const calendarDayPath = (w, date) => `workspaces/${w}/calendarDays/${date}`; // D-42
export const receiptPath = (w, op) => `workspaces/${w}/operationReceipts/${op}`;
export const eventPath = (w, op) => `workspaces/${w}/events/${op}`;
export const auditPath = (w, op) => `workspaces/${w}/auditLog/${op}`;
