// 団体設定API（本人）：VPS版 ProfileController@groupEdit/groupUpdate の代替
import { ok, fail, readJson, asString } from './util.js';
import { hashPassword, verifyPassword, tokenHash } from './crypto.js';
import { getSession, requireAuth } from './session.js';
import { parseCookies, SESSION_COOKIE } from './util.js';

function isEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

// GET /api/group（自団体の情報）
export async function handleGroupShow(request, env) {
  const { error, user } = await requireAuth(request, env);
  if (error) return fail('ログインしてください。', 401);
  return ok(user);
}

// PATCH /api/group（自団体の情報編集）
export async function handleGroupUpdate(request, env) {
  const { error, user } = await requireAuth(request, env);
  if (error) return fail('ログインしてください。', 401);
  const b = await readJson(request);
  const patch = {};
  const errors = {};
  if (b?.name !== undefined) {
    const v = asString(b.name).trim();
    if (!v) errors.name = ['団体名を入力してください。'];
    else if (v.length > 255) errors.name = ['団体名は255文字以内で入力してください。'];
    else patch.name = v;
  }
  if (b?.account_name !== undefined) {
    const v = asString(b.account_name).trim();
    if (!v) errors.account_name = ['アカウント名を入力してください。'];
    else if (v.length > 255) errors.account_name = ['アカウント名は255文字以内で入力してください。'];
    else {
      const dup = await env.DB.prepare('SELECT id FROM users WHERE account_name = ? AND id != ?')
        .bind(v, user.id)
        .first();
      if (dup) errors.account_name = ['そのアカウント名は既に使われています。'];
      else patch.account_name = v;
    }
  }
  if (b?.contact_email !== undefined) {
    const v = asString(b.contact_email).trim();
    if (v && !isEmail(v)) errors.contact_email = ['連絡用メールが正しくありません。'];
    else if (v.length > 255) errors.contact_email = ['連絡用メールは255文字以内で入力してください。'];
    else patch.contact_email = v || null;
  }
  if (b?.contact_phone !== undefined) {
    const v = asString(b.contact_phone).trim();
    if (v.length > 20) errors.contact_phone = ['連絡用電話は20文字以内で入力してください。'];
    else patch.contact_phone = v || null;
  }
  if (Object.keys(errors).length) return fail('入力に誤りがあります。', 422, errors);
  if (Object.keys(patch).length) {
    const sets = Object.keys(patch).map((k) => `${k} = ?`).join(', ');
    await env.DB.prepare(`UPDATE users SET ${sets}, updated_at = ? WHERE id = ?`)
      .bind(...Object.values(patch), new Date().toISOString(), user.id)
      .run();
  }
  const fresh = await env.DB.prepare(
    'SELECT id, name, account_name, contact_email, contact_phone, ad_enabled, is_admin FROM users WHERE id = ?'
  )
    .bind(user.id)
    .first();
  fresh.ad_enabled = !!fresh.ad_enabled;
  fresh.is_admin = !!fresh.is_admin;
  return ok(fresh);
}

// POST /api/group/password（本人のパスワード変更：現在のパスワード必須）
export async function handleGroupPassword(request, env) {
  const s = await getSession(request, env);
  if (!s) return fail('ログインしてください。', 401);
  const b = await readJson(request);
  const current = typeof b?.current_password === 'string' ? b.current_password : '';
  const password = typeof b?.password === 'string' ? b.password : '';
  const confirm = typeof b?.password_confirmation === 'string' ? b.password_confirmation : '';
  const errors = {};
  if (!current) errors.current_password = ['現在のパスワードを入力してください。'];
  if (!password) errors.password = ['新しいパスワードを入力してください。'];
  else if (password.length < 4) errors.password = ['新しいパスワードは4文字以上で入力してください。'];
  else if (password !== confirm) errors.password = ['新しいパスワードと確認入力が一致しません。'];
  if (Object.keys(errors).length) return fail('入力に誤りがあります。', 422, errors);
  const row = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(s.user.id).first();
  if (!row || !(await verifyPassword(current, row.password_hash))) {
    return fail('現在のパスワードが違います。', 422, { current_password: ['違います。'] });
  }
  await env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
    .bind(await hashPassword(password), new Date().toISOString(), s.user.id)
    .run();
  // 他端末のセッションは無効化し、今の端末は維持する
  const cookies = parseCookies(request);
  const myHash = cookies[SESSION_COOKIE] ? await tokenHash(cookies[SESSION_COOKIE]) : null;
  if (myHash) {
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
      .bind(s.user.id, myHash)
      .run();
  }
  return ok(null);
}
