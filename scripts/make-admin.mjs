// 初期管理者を作るためのSQLを生成する（Nodeで実行、新規ライブラリなし）
// 使い方: node scripts/make-admin.mjs "団体名" "アカウント名" "パスワード"
// 出力されたINSERT文を `wrangler d1 execute court-db --file=...` で流す。
// ハッシュ方式は src/crypto.js と同一（PBKDF2-HMAC-SHA256 6万回）。

const [name, account, password] = process.argv.slice(2);
if (!name || !account || !password || password.length < 4) {
  console.error('使い方: node scripts/make-admin.mjs "団体名" "アカウント名" "パスワード(4文字以上)"');
  process.exit(1);
}

function b64url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
const bits = await crypto.subtle.deriveBits(
  { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 60000 },
  key,
  256
);
const hash = `pbkdf2$60000$${b64url(salt)}$${b64url(new Uint8Array(bits))}`;
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
console.log(
  `INSERT INTO users (name, account_name, password_hash, ad_enabled, is_admin) VALUES (${q(name)}, ${q(account)}, ${q(hash)}, 1, 1);`
);
