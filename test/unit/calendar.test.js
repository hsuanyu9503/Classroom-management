// 上課日曆與實際課表的解析（web/src/data/calendar.js；D-42、HANDOFF §4.1 REV-011）。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_PERIODS, addDays, attendable, daysBetween, isValidDate, isoWeekday, nextSchoolDay, resolveDay, suggestTerm,
  termFor, termProblem, todayInTaipei,
} from '../../web/src/data/calendar.js';

const terms = {
  terms: {
    '115-1': { startDate: '2026-08-30', endDateExclusive: '2027-01-21', label: '115 上', status: 'active' },
    '115-2': { startDate: '2027-02-11', endDateExclusive: '2027-07-01', label: '115 下', status: 'active' },
    '114-2': { startDate: null, endDateExclusive: null, label: null, status: 'removed' },
  },
};
const classes = {
  A: { name: '701', status: 'active' },
  B: { name: '803', status: 'active' },
  Z: { name: '舊班', status: 'archived' },
};
const slot = (termId, key, classId, subject = '國文', status = 'active') => ({ termId, slotKey: key, classId, subject, status });
const change = (period, action, classId = null, subject = null, status = 'active') => ({ period, action, classId, subject, note: '', status });
// 2026-12-07 是星期一；2026-12-09 星期三；2026-12-12 星期六
const MON = '2026-12-07';
const slots = [
  slot('115-1', '1-1', 'A'), slot('115-1', '1-2', 'B', '英語'), slot('115-1', '1-6', 'A', '數學'),
  slot('115-1', '3-1', 'B', '英語'), slot('115-1', '3-5', 'A', '體育'), // 週三預設 4 節：第 5 節超過
  slot('115-1', '5-3', 'Z', '社會'), slot('115-1', '1-4', 'A', '自然', 'removed'),
];
const ctx = (o = {}) => ({ terms, slots, classes, ...o });

describe('日期工具', () => {
  it('合法日期（含閏年）、ISO 星期、加減天數、相差天數', () => {
    assert.equal(isValidDate('2028-02-29'), true);
    assert.equal(isValidDate('2027-02-29'), false);
    assert.equal(isValidDate('2027-04-31'), false);
    assert.equal(isValidDate('2027-4-01'), false);
    assert.equal(isoWeekday(MON), 1);
    assert.equal(isoWeekday('2026-12-13'), 7);
    assert.equal(addDays('2027-02-28', 1), '2027-03-01');
    assert.equal(addDays('2028-02-28', 1), '2028-02-29');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(daysBetween('2027-01-01', '2027-07-20'), 200);
  });

  it('「今天」固定台灣時間（D42-Q5）：UTC 16:30 已是台灣隔天', () => {
    assert.equal(todayInTaipei(new Date('2026-12-07T15:59:00Z')), '2026-12-07');
    assert.equal(todayInTaipei(new Date('2026-12-07T16:00:00Z')), '2026-12-08');
  });
});

describe('學期（D42-Q6）', () => {
  it('所屬學期：開始日含、結束日不含；撤回的學期不算；寒暑假為 null', () => {
    assert.equal(termFor('2026-08-30', terms), '115-1');
    assert.equal(termFor('2027-01-20', terms), '115-1');
    assert.equal(termFor('2027-01-21', terms), null);
    assert.equal(termFor('2027-02-11', terms), '115-2');
    assert.equal(termFor('2027-07-01', terms), null);
    assert.equal(termFor('2026-01-01', terms), null);
    assert.equal(termFor('2026-12-07', null), null);
  });

  it('檢查：代碼、日期、先後、200 天、名稱、與其他學期重疊（修改自己不算重疊）', () => {
    const ok = { termId: '116-1', startDate: '2027-08-30', endDateExclusive: '2028-01-21', label: '116 上' };
    assert.equal(termProblem(ok, terms), null);
    assert.match(termProblem({ ...ok, termId: '116-3' }, terms), /學期代碼/);
    assert.match(termProblem({ ...ok, startDate: '2027-02-30' }, terms), /正確/);
    assert.match(termProblem({ ...ok, endDateExclusive: '2027-08-30' }, terms), /晚於/);
    assert.match(termProblem({ ...ok, endDateExclusive: '2028-03-20' }, terms), /200/);
    assert.match(termProblem({ ...ok, label: ' ' }, terms), /名稱/);
    assert.match(termProblem({ ...ok, startDate: '2027-06-15', endDateExclusive: '2027-09-01' }, terms), /重疊/);
    assert.equal(termProblem({ termId: '115-2', startDate: '2027-02-12', endDateExclusive: '2027-07-01', label: '改' }, terms), null);
  });

  it('建議值：民國學年度轉西元', () => {
    assert.deepEqual(suggestTerm('115-1'), { startDate: '2026-08-30', endDateExclusive: '2027-01-21', label: '115 學年度上學期' });
    assert.equal(suggestTerm('115-2').startDate, '2027-02-11');
    assert.equal(suggestTerm('x'), null);
  });
});

describe('resolveDay（REV-011）', () => {
  it('平常的星期一：依學期課表；撤回的格子不顯示；科目與班名', () => {
    const r = resolveDay(MON, ctx());
    assert.equal(r.schoolDay, true);
    assert.equal(r.termId, '115-1');
    assert.equal(r.effectiveWeekday, 1);
    assert.deepEqual(r.lessons.map((l) => [l.period, l.className, l.subject]), [[1, '701', '國文'], [2, '803', '英語'], [6, '701', '數學']]);
    assert.ok(r.lessons.every((l) => attendable(l)));
  });

  it('跨學期：依日期使用該學期的課表（不以「目前學期」硬編碼）', () => {
    const r = resolveDay('2027-02-15', ctx({ slots: [...slots, slot('115-2', '1-1', 'B', '英語')] }));
    assert.equal(r.termId, '115-2');
    // 呼叫者只傳入所屬學期的格子；這裡同時傳入兩學期，解析只取有效星期，確認呼叫者依 termId 過濾的重要性
    assert.ok(r.lessons.some((l) => l.classId === 'B'));
  });

  it('不在學期內、週末：沒有課並標示原因', () => {
    assert.equal(resolveDay('2027-01-25', ctx()).reason, 'no-term');
    const sat = resolveDay('2026-12-12', ctx());
    assert.equal(sat.schoolDay, false);
    assert.equal(sat.reason, 'weekend');
    assert.deepEqual(sat.lessons, []);
  });

  it('假日與停課：沒有課；當天調課不生效並標示（D42-Q3），取消不需要標示', () => {
    const changes = [change(1, 'add', 'A', '補課'), change(2, 'cancel')];
    const h = resolveDay(MON, ctx({ calendarDay: { date: MON, type: 'holiday', label: '國定假日', status: 'active' }, changes }));
    assert.equal(h.reason, 'holiday');
    assert.deepEqual(h.lessons, []);
    assert.deepEqual(h.warnings, [{ type: 'change-not-applied', period: 1, reason: 'holiday' }]);
    assert.equal(resolveDay(MON, ctx({ calendarDay: { type: 'no-school', label: '颱風', status: 'active' } })).reason, 'no-school');
  });

  it('撤回的例外日：回到預設', () => {
    const r = resolveDay(MON, ctx({ calendarDay: { type: null, label: null, status: 'removed' } }));
    assert.equal(r.schoolDay, true);
    assert.equal(r.lessons.length, 3);
  });

  it('補課日：週六比照指定星期的課表與節數（SPEC §5 第 6 項）', () => {
    const r = resolveDay('2026-12-12', ctx({ calendarDay: { type: 'makeup', makeupWeekday: 1, label: '補課', status: 'active' } }));
    assert.equal(r.schoolDay, true);
    assert.equal(r.effectiveWeekday, 1);
    assert.deepEqual(r.lessons.map((l) => l.period), [1, 2, 6]);
  });

  it('一般活動：顯示名稱，不影響上課', () => {
    const r = resolveDay(MON, ctx({ calendarDay: { type: 'event', label: '運動會', status: 'active' } }));
    assert.equal(r.event, '運動會');
    assert.equal(r.lessons.length, 3);
  });

  it('節數上限：超過當天節數的格子標示 overflow，不可點名', () => {
    const wed = resolveDay('2026-12-09', ctx());
    assert.equal(wed.periodCount, DEFAULT_PERIODS[3].count);
    const p5 = wed.lessons.find((l) => l.period === 5);
    assert.equal(p5.overflow, true);
    assert.equal(attendable(p5), false);
    // 節數改少
    const fewer = resolveDay(MON, ctx({ schedule: { periodsByWeekday: { 1: { count: 4, amLastPeriod: 4 } } } }));
    assert.equal(fewer.lessons.find((l) => l.period === 6).overflow, true);
    // 星期沒有設定節數＝0 節，全部超過
    assert.ok(resolveDay(MON, ctx({ schedule: { periodsByWeekday: {} } })).lessons.every((l) => l.overflow));
  });

  it('調課：replace 取代、add 加課、cancel 保留並標示取消、removed 回到學期課表', () => {
    const changes = [change(1, 'replace', 'B', '英語'), change(3, 'add', 'A', '補課'), change(6, 'cancel'), change(2, 'replace', 'A', '國文', 'removed')];
    const r = resolveDay(MON, ctx({ changes }));
    const by = Object.fromEntries(r.lessons.map((l) => [l.period, l]));
    assert.equal(by[1].classId, 'B');
    assert.equal(by[1].source, 'change-replace');
    assert.equal(by[1].replaced.classId, 'A');
    assert.equal(by[3].source, 'change-add');
    assert.equal(by[6].cancelled, true);
    assert.equal(attendable(by[6]), false);
    assert.equal(by[2].classId, 'B'); // removed：回到學期課表
    assert.equal(by[2].source, 'timetable');
  });

  it('只影響當天：其他日期不受調課影響（呼叫者只傳入當天的調課）', () => {
    const r = resolveDay(addDays(MON, 7), ctx());
    assert.equal(r.lessons[0].classId, 'A');
  });

  it('加課蓋過既有的課、取消沒有課的節次：標示警告', () => {
    const r = resolveDay(MON, ctx({ changes: [change(1, 'add', 'B', '英語'), change(5, 'cancel')] }));
    assert.deepEqual(r.warnings.map((w) => w.type).sort(), ['add-over-lesson', 'cancel-without-lesson']);
  });

  it('封存班級與找不到的班級：標示，不可點名，不從畫面消失', () => {
    const fri = resolveDay('2026-12-11', ctx());
    assert.equal(fri.lessons.length, 1);
    assert.equal(fri.lessons[0].archived, true);
    assert.equal(attendable(fri.lessons[0]), false);
    const missing = resolveDay(MON, ctx({ classes: { B: classes.B } }));
    assert.equal(missing.lessons[0].missing, true);
  });

  it('閏年 2/29 的星期與解析', () => {
    const t = { terms: { '116-2': { startDate: '2028-02-11', endDateExclusive: '2028-07-01', label: 'x', status: 'active' } } };
    const r = resolveDay('2028-02-29', { terms: t, slots: [slot('116-2', '2-1', 'A')], classes });
    assert.equal(r.weekday, 2);
    assert.equal(r.lessons[0].classId, 'A');
  });
});

describe('下一個上課日（D-15、D-20）', () => {
  it('跳過週末與假日；60 天內找不到為 null', () => {
    const holidays = new Set(['2026-12-14']);
    const info = (d) => resolveDay(d, ctx({ calendarDay: holidays.has(d) ? { type: 'holiday', label: 'x', status: 'active' } : null }));
    assert.equal(nextSchoolDay('2026-12-11', info), '2026-12-15'); // 星期五 → 跳過週末與星期一的假日
    assert.equal(nextSchoolDay('2027-01-20', (d) => resolveDay(d, { terms: { terms: {} } })), null);
  });
});

describe('0 節（D-54：維持 D-42 的日曆判斷，0 節仍是上課日；PR #12 REV-038）', () => {
  const zeroMon = { periodsByWeekday: { 2: { count: 7, amLastPeriod: 4 }, 3: { count: 4, amLastPeriod: 4 }, 4: { count: 7, amLastPeriod: 4 }, 5: { count: 7, amLastPeriod: 4 } } };
  it('平日 0 節：仍是上課日、periodCount 0；既有的格子全部標示超過、不可點名、不從結果消失', () => {
    const r = resolveDay(MON, ctx({ schedule: zeroMon }));
    assert.equal(r.schoolDay, true);
    assert.equal(r.reason, null);
    assert.equal(r.periodCount, 0);
    assert.equal(r.lessons.length, 3);
    assert.ok(r.lessons.every((l) => l.overflow && !attendable(l)));
  });

  it('下一個上課日：0 節的平日仍算上課日（不跳過）', () => {
    const info = (d) => resolveDay(d, ctx({ schedule: zeroMon }));
    assert.equal(nextSchoolDay('2026-12-04', info), MON); // 星期五 → 下一個星期一（0 節）
  });

  it('封存班級在 0 節的日子：同時標示封存與超過', () => {
    const fri = resolveDay('2026-12-11', ctx({ schedule: { periodsByWeekday: {} } }));
    assert.equal(fri.lessons[0].archived, true);
    assert.equal(fri.lessons[0].overflow, true);
  });
});
