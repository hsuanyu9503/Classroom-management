// 同一頁重建畫面時沿用表單草稿的判斷（D-5、D-53；PR #12 REV-034）。純函式，不依賴 DOM。
//
// - 頁面身分（identity）與重建版本分開：只有同一個工作階段、同一個空間、同一個完整路由才算同一頁。
// - 表單標示業務目標（data-target：班級、學期、日期、月份…）與資料版本（data-version）：
//   - 目標不同：草稿不套用（不同班級、學期、日期、月份之間互不沿用）；
//   - 目標相同、版本相同：沿用；
//   - 草稿是在資料讀完之前填的（版本 'pending'）：沿用（送出時再以伺服器的現況比對）；
//   - 目標相同、版本不同（資料已被更新）：不沿用，並告知老師草稿沒有套用（不讓舊草稿默默搭配新版本送出）。
//   沒有標示目標的表單一律不沿用。

/** 草稿與新畫面的表單比對：'restore'｜'drop'｜'none' */
export function draftDecision(saved, now) {
  if (!saved || !now || !saved.target || !now.target || saved.form !== now.form || saved.target !== now.target) return 'none';
  if (saved.version === now.version || saved.version === 'pending') return 'restore';
  return 'drop';
}

/** 是不是同一頁（頁面身分相同；沒有身分＝不是） */
export const samePageIdentity = (prev, next) => !!prev && !!next && prev === next;
