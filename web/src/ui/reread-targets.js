// 送出結果的「重新讀取」目標（PR #12 REV-036-R2-C、REV-036-R3-C1／C2）。純函式，不依賴 DOM 或 Firebase。
//
// 三者分開：
//   - 來源工作階段（REV-033）：session.origin()，決定命令能不能送出；
//   - 來源頁面：使用者按下送出時的頁面，只用來送出，不決定重新讀取；
//   - 實際命令目標：由**凍結的命令**（workspaceId、commandType、intent、classId）推導，與送出時或準備完成時的目前頁面無關。
// 重新讀取的狀態只在「每一個實際目標」的資料確實讀到之後才是 ok；不會自動在背景讀取其他頁面（Spark 讀取成本）。
//
// 每個目標：{ id, keys, href }。keys 是頁面讀取快取（pages.js 的 load 鍵）中任何一個讀到就算讀到這個目標的鍵；
// href 是可以讀到這個目標的頁面。

const enc = encodeURIComponent;

/** 一個命令的實際目標（未知的命令類型＝沒有可以確認的目標，回傳空陣列） */
export function targetsOf(cmd) {
  const w = cmd?.workspaceId;
  const i = cmd?.intent ?? {};
  switch (cmd?.commandType) {
    case 'calendarDay.set': {
      const month = String(i.date).slice(0, 7);
      // 那個月份的日曆清單，或那一天（今天的課）
      return [{ id: `calendar:${month}`, keys: [`calendar:${w}:${month}`, `day:${w}:${i.date}`], href: `#/settings/${month}` }];
    }
    case 'term.set':
      return [{ id: 'terms', keys: [`terms:${w}`], href: '#/settings' }];
    case 'schedule.update':
      return [{ id: 'schedule', keys: [`schedule:${w}`], href: '#/settings' }];
    case 'timetableSlot.set':
      return [{ id: `slots:${i.termId}`, keys: [`slots:${w}:${i.termId}`], href: `#/timetable/${enc(i.termId)}` }];
    case 'timetableChange.set':
      return [{ id: `changes:${i.date}`, keys: [`changes:${w}:${i.date}`], href: `#/changes/${i.date}` }];
    case 'class.create':
      return [{ id: 'classes', keys: [`classes:${w}`], href: '#/' }];
    case 'class.update':
    case 'class.archive':
      return [{ id: `class:${cmd.classId}`, keys: [`class:${w}/${cmd.classId}`], href: `#/classes/${enc(w)}/${enc(cmd.classId)}` }];
    case 'roster.add':
    case 'roster.deactivate':
    case 'roster.changeSeat':
      // 名冊（M5，前置文件 §12）：目標是那一班的**完整名冊**讀取（版本、全部在籍、學生）。
      // 一個匯入序列的所有批次都在同一班＝一個目標；只讀到單一學生、單一在籍或其他班都不算
      return [{ id: `roster:${cmd.classId}`, keys: [`roster:${w}:${cmd.classId}`], href: `#/classes/${enc(w)}/${enc(cmd.classId)}/roster` }];
    case 'allowlist.add':
    case 'allowlist.revoke':
      return [{ id: 'allowlist', keys: ['allowlist'], href: '#/admin/users' }];
    case 'principal.disable':
      return [{ id: 'principals', keys: ['principals'], href: '#/admin/users' }];
    default:
      return [];
  }
}

/** 多個命令（序列）的目標，依 id 去除重複 */
export function targetsOfAll(cmds) {
  const m = new Map();
  for (const c of cmds) for (const t of targetsOf(c)) if (!m.has(t.id)) m.set(t.id, t);
  return [...m.values()];
}

/**
 * 依目前的讀取快取判斷重新讀取的狀態。cache.get(key) → { status: 'loading'|'ok'|'error' } 或 undefined（還沒讀）。
 * @returns {{ state: 'ok'|'loading'|'failed'|'elsewhere'|null, pending: number, total: number, href: string|null }}
 *   ok：每一個目標都已讀到；failed：有目標讀取失敗（且沒有讀到）；loading：有目標正在讀取；
 *   elsewhere：有目標還沒讀（不在那個頁面），pending＝還沒讀的目標數，href＝其中第一個的頁面；
 *   null：沒有可以確認的目標。
 */
export function rereadStatus(targets, cache) {
  if (!targets?.length) return { state: null, pending: 0, total: 0, href: null };
  const per = targets.map((t) => {
    const es = t.keys.map((k) => cache.get(k)).filter(Boolean);
    if (es.some((e) => e.status === 'ok')) return 'ok';
    if (es.some((e) => e.status === 'loading')) return 'loading';
    if (es.some((e) => e.status === 'error')) return 'failed';
    return 'unread';
  });
  const unread = targets.filter((_, k) => per[k] === 'unread');
  const href = unread[0]?.href ?? null;
  const total = targets.length;
  if (per.includes('failed')) return { state: 'failed', pending: unread.length, total, href: targets[per.indexOf('failed')].href };
  if (per.includes('loading')) return { state: 'loading', pending: unread.length, total, href };
  if (unread.length) return { state: 'elsewhere', pending: unread.length, total, href };
  return { state: 'ok', pending: 0, total, href: null };
}
