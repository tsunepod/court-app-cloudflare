// 共通の小さな道具箱：JSON応答・Cookie・入力チェック
export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

export function ok(data) {
  return json({ success: true, data });
}

export function fail(message, status = 400, errors) {
  const body = { success: false, message };
  if (errors) body.errors = errors;
  return json(body, status);
}

// リクエストのCookieを {名前: 値} に分解する
export function parseCookies(request) {
  const out = {};
  const header = request.headers.get('Cookie');
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export const SESSION_COOKIE = 'session';

// ログイン保持のCookie文を作る（本番httpsではSecure付き）
export function makeSessionCookie(token, maxAge, secure) {
  let c = `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
  if (secure) c += '; Secure';
  return c;
}

export function clearSessionCookie(secure) {
  let c = `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  if (secure) c += '; Secure';
  return c;
}

// JSONボディを読む（壊れていたらnull）
export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

// 文字列の長さチェック用
export function asString(v) {
  return typeof v === 'string' ? v : '';
}

export function nowSec() {
  return Math.floor(Date.now() / 1000);
}
