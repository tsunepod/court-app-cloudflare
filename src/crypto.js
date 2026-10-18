// パスワードのハッシュ化（不可逆の暗号化）とトークン生成
// Web Crypto（ブラウザやWorkerに標準搭載の暗号機能）のみ使用。新規ライブラリなし。

// WorkersのPBKDF2は上限10万回。余裕を見て6万回にする
export const ITERATIONS = 60000;
const SALT_LEN = 16;
const KEY_LEN = 32;

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function hex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// パスワード→保存用のハッシュ文字列
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_LEN));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
    key,
    KEY_LEN * 8
  );
  return `pbkdf2$${ITERATIONS}$${b64url(salt)}$${b64url(new Uint8Array(bits))}`;
}

// パスワードの照合（タイミング攻撃されにくい比較）
export async function verifyPassword(password, stored) {
  try {
    const [algo, iter, saltB64, hashB64] = String(stored).split('$');
    if (algo !== 'pbkdf2' || !iter || !saltB64 || !hashB64) return false;
    const salt = unb64url(saltB64);
    const expected = unb64url(hashB64);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
      'deriveBits',
    ]);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: Number(iter) },
      key,
      expected.length * 8
    );
    const actual = new Uint8Array(bits);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
    return diff === 0;
  } catch {
    return false;
  }
}

// セッション用のランダムなトークン（Cookieに入れる生値）
export function newToken() {
  return b64url(crypto.getRandomValues(new Uint8Array(32)));
}

// トークンのSHA-256（DBに保存するのはこちら。漏れてもCookieとして使えない）
export async function tokenHash(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return hex(new Uint8Array(digest));
}
