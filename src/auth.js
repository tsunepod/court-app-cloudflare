// 公開登録・ログイン・ログアウト・セッション確認
import { json, ok, fail, readJson, asString, nowSec, makeSessionCookie, clearSessionCookie } from './util.js';
import { hashPassword, verifyPassword, newToken, tokenHash } from './crypto.js';
import { getSession, publicUser } from './session.js';

const REMEMBER_SEC = 30 * 24 * 3600; // 保持あり＝30日
const SESSION_SEC = 12 * 3600; // 保持なし＝12時間
const MAX_FAILS = 5; // 5回失敗で一時ロック（VPS版の試行制限に相当）
const LOCK_SEC = 60;

function isEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

// POST /api/register
export async function handleRegister(request, env) {
  const b = await readJson(request);
  if (!b) return fail('入力を読み取れませんでした。', 422);

  // 人間確認v1：罠項目（botが入れがち）が空＋「私はロボットではありません」相当のチェック必須
  if (asString(b.website) !== '') return fail('登録できませんでした。', 422);
  if (b.human_confirm !== true) return fail('人間確認のチェックを入れてください。', 422, { human_confirm: ['チェックが必要です。'] });

  const name = asString(b.name).trim();
  const account = asString(b.account_name).trim();
  const contactEmail = asString(b.contact_email).trim();
  const contactPhone = asString(b.contact_phone).trim();
  const password = typeof b.password === 'string' ? b.password : '';
  const confirm = typeof b.password_confirmation === 'string' ? b.password_confirmation : '';
  const errors = {};
  if (!name) errors.name = ['団体名を入力してください。'];
  else if (name.length > 255) errors.name = ['団体名は255文字以内で入力してください。'];
  if (!account) errors.account_name = ['アカウント名を入力してください。'];
  else if (account.length > 255) errors.account_name = ['アカウント名は255文字以内で入力してください。'];
  if (contactEmail && !isEmail(contactEmail)) errors.contact_email = ['連絡用メールが正しくありません。'];
  else if (contactEmail.length > 255) errors.contact_email = ['連絡用メールは255文字以内で入力してください。'];
  if (contactPhone.length > 20) errors.contact_phone = ['連絡用電話は20文字以内で入力してください。'];
  if (!password) errors.password = ['パスワードを入力してください。'];
  else if (password.length < 4) errors.password = ['パスワードは4文字以上で入力してください。'];
  else if (password !== confirm) errors.password = ['パスワードと確認入力が一致しません。'];
  if (Object.keys(errors).length) return fail('入力に誤りがあります。', 422, errors);

  const dup = await env.DB.prepare('SELECT id FROM users WHERE account_name = ?').bind(account).first();
  if (dup) return fail('そのアカウント名は既に使われています。', 422, { account_name: ['既に使われています。'] });

  const passwordHash = await hashPassword(password);
  const r = await env.DB.prepare(
    'INSERT INTO users (name, account_name, contact_email, contact_phone, password_hash, ad_enabled, is_admin) VALUES (?, ?, ?, ?, ?, 1, 0)'
  )
    .bind(name, account, contactEmail || null, contactPhone || null, passwordHash)
    .run();
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(r.meta.last_row_id).first();
  return json({ success: true, data: publicUser(user) }, 201);
}

// POST /api/login
export async function handleLogin(request, env, secure) {
  const b = await readJson(request);
  if (!b) return fail('入力を読み取れませんでした。', 422);
  const account = asString(b.account_name).trim();
  const password = typeof b.password === 'string' ? b.password : '';
  const remember = b.remember === true;
  if (!account || !password) return fail('アカウント名とパスワードを入力してください。', 422);

  const user = await env.DB.prepare('SELECT * FROM users WHERE account_name = ?').bind(account).first();
  // 存在しない団体でも同じ文面にする（当て推量されにくくするため）
  const bad = () => fail('アカウント名かパスワードが違います。', 422);
  if (!user) {
    // 時間差で存在を推測されにくくする小細工
    await hashPassword('dummy');
    return bad();
  }
  const now = nowSec();
  if (user.locked_until && user.locked_until > now) {
    return fail(`試行回数が多すぎます。${user.locked_until - now}秒後にやり直してください。`, 429);
  }
  if (!(await verifyPassword(password, user.password_hash))) {
    const fails = (user.failed_attempts || 0) + 1;
    const locked = fails >= MAX_FAILS ? now + LOCK_SEC : null;
    await env.DB.prepare('UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?')
      .bind(fails, locked, new Date().toISOString(), user.id)
      .run();
    if (locked) return fail(`試行回数が多すぎます。${LOCK_SEC}秒後にやり直してください。`, 429);
    return bad();
  }
  await env.DB.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?')
    .bind(new Date().toISOString(), user.id)
    .run();

  const token = newToken();
  const hash = await tokenHash(token);
  const maxAge = remember ? REMEMBER_SEC : SESSION_SEC;
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(hash, user.id, now + maxAge)
    .run();
  return json(
    { success: true, data: publicUser(user) },
    200,
    { 'Set-Cookie': makeSessionCookie(token, maxAge, secure) }
  );
}

// POST /api/logout
export async function handleLogout(request, env, secure) {
  const s = await getSession(request, env);
  if (s) await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(s.sessionId).run();
  return json({ success: true }, 200, { 'Set-Cookie': clearSessionCookie(secure) });
}

// GET /api/me（ad_enabled・is_admin付き）
export async function handleMe(request, env) {
  const s = await getSession(request, env);
  if (!s) return fail('ログインしてください。', 401);
  return ok(s.user);
}
