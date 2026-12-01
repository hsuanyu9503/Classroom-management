// 純函式：比較、變動欄位、時間戳記佔位符。不依賴 Firebase SDK。

/** 時間戳記佔位符：組裝時使用，送出前換成 serverTimestamp()（見 materialize） */
export const TS = Object.freeze({ __serverTimestamp: true });

export function isTs(v) {
  return v === TS;
}

function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * Firestore Timestamp（或相同介面的值物件）：不可變的值型別（seconds、nanoseconds 唯讀），可以共用原物件。
 * 以介面判斷，values.js 不依賴 Firebase SDK。
 */
export function isTimestampLike(v) {
  return v !== null && typeof v === 'object'
    && typeof v.seconds === 'number' && typeof v.nanoseconds === 'number'
    && typeof v.toMillis === 'function' && typeof v.isEqual === 'function';
}

/** 深度比較；Firestore Timestamp 等有 isEqual 的物件用 isEqual */
export function deepEqual(a, b) {
  if (a === b) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    if (typeof a.isEqual === 'function') return a.isEqual(b);
    if (Array.isArray(a) || Array.isArray(b)) {
      return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
    }
    if (isPlainObject(a) && isPlainObject(b)) {
      const ka = Object.keys(a);
      const kb = Object.keys(b);
      return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
    }
  }
  return false;
}

/** 修訂的 changedFields：值不同、或是時間戳記佔位符（一定會變成本次的 request.time）的欄位，排序且不重複 */
export function changedFields(before, after) {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return [...keys].filter((k) => isTs(after?.[k]) || !deepEqual(before?.[k], after?.[k])).sort();
}

/** 把佔位符換成真正的值（例如 serverTimestamp()）；遞迴處理 map 與 list */
export function materialize(value, tsFactory) {
  if (isTs(value)) return tsFactory();
  if (Array.isArray(value)) return value.map((v) => materialize(v, tsFactory));
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, materialize(v, tsFactory)]));
  }
  return value;
}

/**
 * 深度凍結（凍結操作用；SPEC §4.3 第 1 點）。
 * 父物件已經凍結時仍會處理子物件（REV-015）；以 WeakSet 避免循環參照。
 */
export function deepFreeze(value, seen = new WeakSet()) {
  if (value && typeof value === 'object' && !seen.has(value)) {
    seen.add(value);
    for (const v of Object.values(value)) deepFreeze(v, seen);
    Object.freeze(value);
  }
  return value;
}

/**
 * 深複製（REV-015-R2 契約）。支援的型別：
 *   - 基本型別、null、undefined：原值；
 *   - 普通物件（prototype 為 Object.prototype 或 null）與陣列：逐層複製；
 *   - TS 佔位符：保留原物件（以身分辨識）；
 *   - Timestamp（isTimestampLike）：保留原物件（不可變的值型別，共用是安全的；deepFreeze 會再凍結它）。
 * 其他物件（Date、Map、Set、一般類別等）：**拒絕**（丟出 TypeError），不宣稱已與呼叫者隔離。
 */
export function deepCopy(value) {
  if (value === null || typeof value !== 'object') return value;
  if (isTs(value)) return value; // 佔位符以身分辨識，不能複製
  if (Array.isArray(value)) return value.map(deepCopy);
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deepCopy(v)]));
  if (isTimestampLike(value)) return value;
  throw new TypeError(`不支援的物件型別：${value.constructor?.name ?? typeof value}（只支援普通物件、陣列、Timestamp）`);
}

/** 與呼叫者隔離、深度凍結的副本（REV-015：計畫、命令、序列與操作狀態） */
export function immutableCopy(value) {
  return deepFreeze(deepCopy(value));
}
