// 上課日曆與某一天的實際課表（D-42；HANDOFF §4.1 REV-011）。純函式，不依賴 Firebase SDK。
//
// resolveDay(date, ctx) 的順序（docs/decisions/D-42-calendar.md §5）：
//   1. 所屬學期（settings/terms，startDate ≤ d < endDateExclusive）：找不到＝不在學期內，沒有課。
//   2. 日曆例外（calendarDays/{d}，active）：holiday／no-school＝沒有課；makeup＝有效星期為 makeupWeekday；
//      event 或沒有例外＝d 的星期；週六、日預設沒有課（除非是補課日）。
//   3. 學期課表 timetables/{termId}/slots/{有效星期-節次}（active）。
//   4. 節數上限 settings/schedule.periodsByWeekday[有效星期].count：超過的節次標示 overflow，不當成正常課程。
//   5. 當天調課 timetableChanges/{d}/periods/{節次}（active）：replace 取代、cancel 取消（保留並標示，與撤回不同）、
//      add 加課；removed＝撤回，回到第 3、4 步。沒有課的日子（假日、停課、不在學期內、週末）調課不生效並標示（D42-Q3）。
//   6. 封存班級：標示 archived，不可進入點名；找不到的班級標示 missing。

export const TIMEZONE = 'Asia/Taipei'; // D42-Q5

/** 預設節次（D-27）：週一至週五 7 節、上午 1–4；週三 4 節 */
export const DEFAULT_PERIODS = Object.freeze({
  1: { count: 7, amLastPeriod: 4 },
  2: { count: 7, amLastPeriod: 4 },
  3: { count: 4, amLastPeriod: 4 },
  4: { count: 7, amLastPeriod: 4 },
  5: { count: 7, amLastPeriod: 4 },
});

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** YYYY-MM-DD 且是真正存在的日期（含閏年） */
export function isValidDate(s) {
  const m = typeof s === 'string' && DATE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

function toUtc(s) {
  if (!isValidDate(s)) throw new RangeError(`日期格式錯誤：${s}`);
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
const fmt = (t) => t.toISOString().slice(0, 10);

/** ISO 星期：1＝星期一 … 7＝星期日 */
export function isoWeekday(s) {
  const w = toUtc(s).getUTCDay();
  return w === 0 ? 7 : w;
}

export function addDays(s, n) {
  const t = toUtc(s);
  t.setUTCDate(t.getUTCDate() + n);
  return fmt(t);
}

/** 兩個日期相差的天數（b − a） */
export function daysBetween(a, b) {
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
}

/** 台灣時間的「今天」（D42-Q5） */
export function todayInTaipei(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** 學期清單（只有 active），依開始日排序 */
export function activeTerms(termsDoc) {
  const terms = termsDoc?.terms ?? {};
  return Object.entries(terms)
    .filter(([, t]) => t?.status === 'active')
    .map(([termId, t]) => ({ termId, ...t }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** 某一天所屬的學期 ID；找不到為 null */
export function termFor(date, termsDoc) {
  const t = activeTerms(termsDoc).find((x) => x.startDate <= date && date < x.endDateExclusive);
  return t ? t.termId : null;
}

/**
 * 學期設定的檢查（網頁端；Rules 不能跨學期比較）：日期合法、開始 < 結束、≤ 200 天、與其他 active 學期不重疊（D42-Q6）。
 * @returns {string|null} 錯誤說明；沒有錯誤為 null
 */
export function termProblem({ termId, startDate, endDateExclusive, label }, termsDoc) {
  if (!/^[0-9]{3}-[12]$/.test(termId ?? '')) return '學期代碼必須是「學年度-1」或「學年度-2」，例如 115-1';
  if (!isValidDate(startDate) || !isValidDate(endDateExclusive)) return '請輸入正確的開始日與結束日';
  if (!(startDate < endDateExclusive)) return '結束日必須晚於開始日';
  if (daysBetween(startDate, endDateExclusive) > 200) return '一個學期最長 200 天';
  if (typeof label !== 'string' || !label.trim() || label.length > 30) return '名稱必須是 1–30 字';
  const overlap = activeTerms(termsDoc).find((t) => t.termId !== termId && startDate < t.endDateExclusive && t.startDate < endDateExclusive);
  if (overlap) return `與 ${overlap.termId}（${overlap.label}）的日期重疊`;
  return null;
}

/** 依一般學年度的建議起訖（D42-Q6；老師確認後才送出）：上學期 8/30～1/21、下學期 2/11～7/1 */
export function suggestTerm(termId) {
  const m = /^([0-9]{3})-([12])$/.exec(termId ?? '');
  if (!m) return null;
  const year = Number(m[1]) + 1911; // 民國學年度 → 開學的西元年
  return m[2] === '1'
    ? { startDate: `${year}-08-30`, endDateExclusive: `${year + 1}-01-21`, label: `${m[1]} 學年度上學期` }
    : { startDate: `${year + 1}-02-11`, endDateExclusive: `${year + 1}-07-01`, label: `${m[1]} 學年度下學期` };
}

const NO_CLASS = new Set(['holiday', 'no-school']);

/**
 * 某一天的實際課表。
 * @param {string} date YYYY-MM-DD
 * @param {{
 *   terms: object|null,                              settings/terms
 *   calendarDay?: object|null,                        calendarDays/{date}
 *   slots?: object[],                                 所屬學期的 timetables/{termId}/slots 全部文件
 *   changes?: object[],                               timetableChanges/{date}/periods 全部文件
 *   schedule?: object|null,                           settings/schedule（沒有時用 D-27 預設）
 *   classes?: Record<string, { name: string, status: string, subject?: string|null }>,
 * }} ctx
 */
export function resolveDay(date, { terms, calendarDay = null, slots = [], changes = [], schedule = null, classes = {} }) {
  const weekday = isoWeekday(date);
  const termId = termFor(date, terms);
  const exception = calendarDay?.status === 'active' ? calendarDay : null;
  const event = exception?.type === 'event' ? exception.label : null;
  const base = { date, weekday, termId, effectiveWeekday: null, schoolDay: false, reason: null, label: exception?.label ?? null, event, lessons: [], warnings: [] };
  const activeChanges = changes.filter((c) => c?.status === 'active').sort((a, b) => a.period - b.period);

  let reason = null;
  let effectiveWeekday = weekday;
  if (!termId) reason = 'no-term';
  else if (exception && NO_CLASS.has(exception.type)) reason = exception.type;
  else if (exception?.type === 'makeup') effectiveWeekday = exception.makeupWeekday;
  else if (weekday >= 6) reason = 'weekend';

  if (reason) {
    // 沒有課的日子：調課不生效並標示（D42-Q3）
    for (const c of activeChanges) if (c.action !== 'cancel') base.warnings.push({ type: 'change-not-applied', period: c.period, reason });
    return { ...base, reason };
  }

  const periods = schedule?.periodsByWeekday ?? DEFAULT_PERIODS;
  const count = periods[String(effectiveWeekday)]?.count ?? 0;
  const lessonOf = (classId, subject, source, extra = {}) => {
    const cls = classes[classId];
    return {
      classId,
      subject,
      className: cls?.name ?? null,
      archived: cls?.status === 'archived',
      missing: !cls,
      source,
      cancelled: false,
      note: '',
      ...extra,
    };
  };

  const byPeriod = new Map();
  for (const s of slots) {
    if (s?.status !== 'active') continue;
    const [wd, p] = String(s.slotKey).split('-').map(Number);
    if (wd !== effectiveWeekday) continue;
    byPeriod.set(p, { period: p, ...lessonOf(s.classId, s.subject, 'timetable') });
  }
  for (const c of activeChanges) {
    const prev = byPeriod.get(c.period);
    if (c.action === 'cancel') {
      // 取消：保留並標示（撤回 removed 才是回到學期課表）
      if (prev) byPeriod.set(c.period, { ...prev, cancelled: true, source: 'change-cancel', note: c.note ?? '' });
      else base.warnings.push({ type: 'cancel-without-lesson', period: c.period });
    } else {
      if (c.action === 'add' && prev) base.warnings.push({ type: 'add-over-lesson', period: c.period });
      byPeriod.set(c.period, { period: c.period, ...lessonOf(c.classId, c.subject, c.action === 'add' ? 'change-add' : 'change-replace', { note: c.note ?? '', replaced: prev ?? null }) });
    }
  }
  const lessons = [...byPeriod.values()]
    .map((l) => ({ ...l, overflow: l.period > count }))
    .sort((a, b) => a.period - b.period);
  return { ...base, effectiveWeekday, schoolDay: true, lessons, periodCount: count };
}

/** 可以進入點名的課（W1-C 用）：沒有取消、沒有超過節數、班級存在且未封存 */
export function attendable(lesson) {
  return !lesson.cancelled && !lesson.overflow && !lesson.archived && !lesson.missing;
}

/**
 * 下一個上課日（D-15、D-20 批改日用）：從 from 的下一天開始找，最多 maxDays 天；找不到為 null。
 * @param {(date: string) => { schoolDay: boolean }} dayInfo 依日期解析（呼叫者先讀好需要的日曆與學期）
 */
export function nextSchoolDay(from, dayInfo, maxDays = 60) {
  for (let i = 1; i <= maxDays; i++) {
    const d = addDays(from, i);
    if (dayInfo(d).schoolDay) return d;
  }
  return null;
}

/** 沒有課的原因（畫面文字） */
export const REASON_TEXT = Object.freeze({
  'no-term': '不在學期內',
  holiday: '假日',
  'no-school': '停課',
  weekend: '週末',
});
