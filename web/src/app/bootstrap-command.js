import { bootstrap } from '../data/commands.js';

/** 第一次登入時建立個人空間的命令（A4）。名稱取自 Google 帳號，沒有時用 email 的帳號部分 */
export function bootstrapCommand(user) {
  const fallback = (user.email ?? '').split('@')[0] || '老師';
  const displayName = (user.displayName ?? '').trim().slice(0, 100) || fallback.slice(0, 100);
  return bootstrap({ actor: { uid: user.uid, email: user.email }, displayName });
}
