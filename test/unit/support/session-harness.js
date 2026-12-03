// session.js 的單元測試共用：模擬的 Auth、資料層（送出與查詢依 plan 回應）、帳號 A／B。
import { createSession } from '../../../web/src/app/session.js';
import { AccessKind } from '../../../web/src/data/account.js';
import { SubmitStatus } from '../../../web/src/data/errors.js';
import { bootstrapCommand } from '../../../web/src/app/bootstrap-command.js';

export const mk = (id) => ({ uid: `uid-${id}`, email: `${id}@example.test`, displayName: id, emailVerified: true, providerData: [{ providerId: 'google.com' }] });
export const A = mk('a');
export const B = mk('b');
export const tick = () => new Promise((r) => setTimeout(r, 0));
export async function until(fn, ms = 1500) {
  const t = Date.now();
  while (!fn()) { if (Date.now() - t > ms) throw new Error('等待逾時'); await tick(); }
}
export const ready = (u) => ({ kind: AccessKind.READY, workspaceId: `ws_${u.uid}`, principal: { displayName: u.displayName, email: u.email, homeWorkspaceId: `ws_${u.uid}` } });

export function harness({ plan = {} } = {}) {
  const log = [];
  let authCb = null;
  let currentUser = null;
  let dbs = 0;
  let inFlight = 0;
  const platform = {
    onAuthStateChanged(cb) { authCb = cb; return () => {}; },
    currentUser: () => currentUser,
    async signInWithGoogle() {},
    async signOut() { currentUser = null; queueMicrotask(() => authCb(null)); },
    createDb() { dbs += 1; return { id: dbs }; },
    async terminateDb() {},
  };
  const data = {
    async checkAccess(_db, user) { log.push(`check:${user.uid}`); return ready(user); },
    async submitCommand(db, cmd) {
      inFlight += 1;
      const key = cmd.intent.slotKey ?? cmd.commandType;
      log.push(`submit:${db.id}:${key}`);
      try {
        const steps = plan[key] ?? [];
        const step = steps.length ? steps.shift() : { status: SubmitStatus.COMPLETED, receipt: { currentVersion: 1 } };
        return step;
      } finally { inFlight -= 1; }
    },
    async queryReceipt(db, cmd) {
      log.push(`query:${db.id}:${cmd.intent.slotKey}`);
      return { status: SubmitStatus.COMPLETED, receipt: { currentVersion: 1 } };
    },
    resetAttemptRegistry() { if (inFlight > 0) throw new Error('執行中'); log.push('retire'); },
    bootstrapCommand,
  };
  const session = createSession({ platform, data, options: { stuckAfterMs: 50 } });
  const emit = (u) => { currentUser = u; authCb(u); };
  return { session, log, emit, io: () => log.filter((x) => x.startsWith('submit') || x.startsWith('query')) };
}

