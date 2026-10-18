// 静的頁の回帰テスト（ブラウザ不要の検査。新規ライブラリなし）
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const pub = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const pages = readdirSync(pub).filter((f) => f.endsWith('.html'));
const read = (f) => readFileSync(join(pub, f), 'utf8');

describe('pages', () => {
  it('リセットは直近の対戦カード記憶を消してから保存する', () => {
    const s = read('index.html');
    const body = s.match(/function resetAll\(\) \{([\s\S]*?)\n    \}/)[1];
    const clearAt = body.indexOf('v2lastAssignment = null');
    const saveAt = body.indexOf('saveState(');
    assert.ok(clearAt >= 0, 'v2lastAssignment のクリアがない');
    assert.ok(saveAt > clearAt, '保存より先にクリアすること');
  });

  it('合体アプリのトップレベルに重複宣言がない', () => {
    const m = read('index.html').match(/<script>([\s\S]*)<\/script>/);
    // トップレベルは行頭4スペース。関数内（8スペース以降）は別スコープのため対象外
    const names = [...m[1].matchAll(/^    (?:let|const|function)\s+([A-Za-z_$][\w$]*)/gm)].map((x) => x[1]);
    const dupes = names.filter((n, i) => names.indexOf(n) !== i);
    assert.deepEqual([...new Set(dupes)], []);
  });

  it('blade残留・廃止リンクがない', () => {
    const banned = ['{{', '@verbatim', '@endverbatim', 'csrf', '/contact/', 'weather.html', 'love-type', 'proxy.php'];
    for (const f of pages) {
      const html = read(f);
      for (const b of banned) assert.ok(!html.includes(b), `${f} に ${b} が残っている`);
    }
  });

  it('古い画面の検知と案内がある', () => {
    const s = read('index.html');
    assert.ok(s.includes('id="v2updateBanner"'), '案内バナーがない');
    assert.ok(s.includes('v2checkUpdate'), '版確認がない');
    assert.ok(s.includes('/api/health'), '版の取得先がない');
  });

  it('匿名・会員の旧呼称が残っていない', () => {
    for (const f of pages) {
      const html = read(f);
      assert.ok(!html.includes('匿名'), `${f} に旧呼称`);
      assert.ok(!html.includes('会員モード'), `${f} に旧呼称`);
    }
  });
});
