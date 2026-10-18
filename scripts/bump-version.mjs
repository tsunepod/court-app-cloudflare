// 公開版の番号を上げる（日付が変われば .1 から、同じ日なら +1）。
// `npm run deploy` から自動実行される。直接叩いてもよい。
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'version.js');
const today = new Date().toISOString().slice(0, 10);
const src = readFileSync(file, 'utf8');
const m = src.match(/APP_VERSION = '(\d{4}-\d{2}-\d{2})\.(\d+)'/);
if (!m) {
  console.error('版番号の形式が読めません');
  process.exit(1);
}
const next = m[1] === today ? `${today}.${Number(m[2]) + 1}` : `${today}.1`;
writeFileSync(file, src.replace(m[0], `APP_VERSION = '${next}'`));
console.log(`version -> ${next}`);
