// 純函式：比較、變動欄位、時間戳記佔位符。不依賴 Firebase SDK。

/** 時間戳記佔位符：組裝時使用，送出前換成 serverTimestamp()（見 materialize） */
export const TS = Object.freeze({ __serverTimestamp: true });

export function isTs(v) {
  return v === TS;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && typeof v.isEqual !== 'function';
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

/** 深度凍結（凍結操作用；SPEC §4.3 第 1 點） */
export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}
