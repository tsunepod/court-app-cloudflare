// 公開版の番号。`npm run deploy` 実行時に scripts/bump-version.mjs が自動で上げる。
// 手動で直接 `wrangler deploy` する場合は先に `node scripts/bump-version.mjs` を実行すること。
export const APP_VERSION = '2026-10-18.11';
