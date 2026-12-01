import js from '@eslint/js';
import globals from 'globals';

// 瀏覽器端不得把資料寫入 storage／cookie，也不得開 Firestore 離線快取（CLAUDE.md）。
const browserStorageGuards = {
  'no-restricted-globals': [
    'error',
    { name: 'localStorage', message: '不得使用 localStorage（CLAUDE.md：瀏覽器端不保存學生資料）。' },
    { name: 'sessionStorage', message: '不得使用 sessionStorage（CLAUDE.md：瀏覽器端不保存學生資料）。' },
    { name: 'indexedDB', message: '不得使用 IndexedDB（CLAUDE.md：瀏覽器端不保存學生資料）。' },
  ],
  'no-restricted-properties': [
    'error',
    { object: 'window', property: 'localStorage', message: '不得使用 localStorage。' },
    { object: 'window', property: 'sessionStorage', message: '不得使用 sessionStorage。' },
    { object: 'window', property: 'indexedDB', message: '不得使用 IndexedDB。' },
    { object: 'globalThis', property: 'localStorage', message: '不得使用 localStorage。' },
    { object: 'globalThis', property: 'sessionStorage', message: '不得使用 sessionStorage。' },
    { object: 'globalThis', property: 'indexedDB', message: '不得使用 IndexedDB。' },
    { object: 'document', property: 'cookie', message: '不得使用 cookie。' },
  ],
  'no-restricted-imports': [
    'error',
    {
      paths: [
        {
          name: 'firebase/firestore',
          importNames: [
            'persistentLocalCache',
            'persistentMultipleTabManager',
            'persistentSingleTabManager',
            'enableIndexedDbPersistence',
            'enableMultiTabIndexedDbPersistence',
          ],
          message: '不得開 Firestore 離線快取，只用 memoryLocalCache（CLAUDE.md）。',
        },
        {
          name: 'firebase/auth',
          importNames: ['getAuth', 'indexedDBLocalPersistence'],
          message: '登入保留方式只用 D-43 的 browserLocalPersistence／browserSessionPersistence；getAuth 預設使用 IndexedDB，請用 initializeAuth（web/src/firebase/init.js）。',
        },
      ],
    },
  ],
};

export default [
  { ignores: ['dist/', 'dist-e2e/', 'node_modules/', 'test-results/', 'playwright-report/', '.firebase/'] },
  js.configs.recommended,
  {
    files: ['web/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser },
    },
    rules: browserStorageGuards,
  },
  {
    // REV-014：資料存取層作為檢查依據的讀取只用伺服器內容（getDocFromServer／getDocsFromServer）
    files: ['web/src/data/**/*.js'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'firebase/firestore',
              importNames: [
                'getDoc', 'getDocs', 'getDocFromCache', 'getDocsFromCache', 'onSnapshot',
                'persistentLocalCache', 'persistentMultipleTabManager', 'persistentSingleTabManager',
                'enableIndexedDbPersistence', 'enableMultiTabIndexedDbPersistence',
              ],
              message: '資料存取層不得使用可能回傳快取的讀取或離線快取（REV-014、CLAUDE.md）；請用 getDocFromServer／getDocsFromServer。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['*.js', '*.mjs', 'scripts/**/*.mjs', 'seed/**/*.{js,mjs}', 'test/**/*.{js,mjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
  },
  {
    // page.evaluate() 的回呼在瀏覽器中執行
    files: ['test/e2e/**/*.js'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    rules: {
      'no-unused-vars': ['error', { ignoreRestSiblings: true }],
    },
  },
];
