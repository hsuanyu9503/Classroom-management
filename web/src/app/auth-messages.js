// 登入失敗的說明（SPEC §4.1 A1、DESIGN §4 登入）。不依賴 Firebase SDK。

/** @returns {{ title: string, detail: string }} */
export function signInErrorMessage(code) {
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/user-cancelled':
      return { title: '已取消登入', detail: '登入視窗已關閉，沒有登入。需要時請再按一次「使用 Google 帳號登入」。' };
    case 'auth/popup-blocked':
      return {
        title: '登入視窗被瀏覽器阻擋',
        detail: '請在網址列右側的「已封鎖彈出式視窗」圖示中選擇「一律允許」，再按一次「使用 Google 帳號登入」。',
      };
    case 'auth/network-request-failed':
    case 'auth/timeout':
      return { title: '無法連線', detail: '登入時網路發生錯誤。請確認網路連線後再試一次。' };
    case 'auth/too-many-requests':
      return { title: '嘗試次數過多', detail: '請稍候幾分鐘再試一次。' };
    case 'auth/user-disabled':
      return { title: '這個帳號無法登入', detail: '請聯絡管理者。' };
    default:
      return { title: '登入失敗', detail: `發生未預期的錯誤（${code}）。請再試一次。` };
  }
}
