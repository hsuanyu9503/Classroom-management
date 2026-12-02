// 內建的國定假日清單（D42-Q2、D-55）：老師在「節次與日曆」預覽差異、逐筆勾選後才寫入，寫入後可以撤回；不自動套用。
//
// - 每個學年度一份，必須記錄官方來源與核對日期（REV-039）。**沒有核對紀錄（verified: false）的學年度不能批次匯入**，
//   老師只能逐日加入。
// - 每一天標示類別（kind）：
//     statutory：紀念日及節日實施條例規定放假的節日本身
//     makeup-off：補假（節日適逢週六或週日的補假）
//     adjusted：調整放假（行政院人事行政總處公告）
//   學校自訂的行事曆（例如校慶補假）不列入，由老師逐日加入。
// - 每學年度更新時須經程式碼審查。
const YEARS = Object.freeze({
  // 115 學年度：2026-08 ～ 2027-07
  115: Object.freeze({
    // 尚未逐日核對：開發環境無法連到人事行政總處與全國法規資料庫（2026-12-02）。核對前不提供批次匯入。
    // 2027-02-04（除夕前一日）依 PR #12 第 1 輪審查（REV-039）引用的人事行政總處行事曆與紀念日及節日實施條例補上。
    verified: false,
    checkedAt: null,
    sources: [],
    days: Object.freeze([
      { date: '2026-09-25', label: '中秋節', kind: 'statutory' },
      { date: '2026-09-28', label: '教師節（孔子誕辰紀念日）', kind: 'statutory' },
      { date: '2026-10-10', label: '國慶日', kind: 'statutory' },
      { date: '2026-10-25', label: '臺灣光復紀念日', kind: 'statutory' },
      { date: '2026-12-25', label: '行憲紀念日', kind: 'statutory' },
      { date: '2027-01-01', label: '開國紀念日', kind: 'statutory' },
      { date: '2027-02-04', label: '春節（除夕前一日）', kind: 'statutory' },
      { date: '2027-02-05', label: '農曆除夕', kind: 'statutory' },
      { date: '2027-02-06', label: '春節（初一）', kind: 'statutory' },
      { date: '2027-02-07', label: '春節（初二）', kind: 'statutory' },
      { date: '2027-02-08', label: '春節（初三）', kind: 'statutory' },
      { date: '2027-02-28', label: '和平紀念日', kind: 'statutory' },
      { date: '2027-04-04', label: '兒童節', kind: 'statutory' },
      { date: '2027-04-05', label: '民族掃墓節（清明）', kind: 'statutory' },
      { date: '2027-05-01', label: '勞動節', kind: 'statutory' },
      { date: '2027-06-09', label: '端午節', kind: 'statutory' },
    ]),
  }),
});

export const HOLIDAY_KIND = Object.freeze({ statutory: '法定節日', 'makeup-off': '補假', adjusted: '調整放假' });

/**
 * 某學年度（民國，例如 '115'）的內建清單。
 * @returns {{ verified: boolean, checkedAt: string|null, sources: {title: string, url: string}[], days: {date, label, kind}[] } | null}
 *   沒有清單時為 null；verified 為 false 時畫面不提供批次匯入
 */
export function holidaysFor(year) {
  const y = YEARS[String(year)];
  if (!y) return null;
  return { verified: y.verified, checkedAt: y.checkedAt, sources: y.sources.map((x) => ({ ...x })), days: y.days.map((x) => ({ ...x })) };
}
