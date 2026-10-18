// 管理API（管理者のみ）：VPS版 ProfileController の管理者系＋Role操作の代替
// 用語は現行継承（団体一覧・団体名・アカウント名など）
import { json, ok, fail, readJson, asString } from './util.js';
import { hashPassword } from './crypto.js';
import { requireAdmin } from './session.js';

function isEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

async function memberList(env, userId) {
  const r = await env.DB.prepare(
    'SELECT id, name, line_name, sort_order, is_active, join_count FROM court_members WHERE user_id = ? ORDER BY sort_order, id'
  )
    .bind(userId)
    .all();
  return (r.results || []).map((m) => ({ ...m, is_active: !!m.is_active }));
}

// GET /api/admin/users（団体一覧）
export async function handleAdminList(request, env) {
  const a = await requireAdmin(request, env);
  if (a.error === 'auth') return fail('ログインしてください。', 401);
  if (a.error) return fail('管理者権限が必要です。', 403);
  const r = await env.DB.prepare(
    'SELECT id, name, account_name, contact_email, contact_phone, ad_enabled, is_admin, created_at FROM users ORDER BY id'
  ).all();
  const data = (r.results || []).map((u) => ({ ...u, ad_enabled: !!u.ad_enabled, is_admin: !!u.is_admin }));
  return ok(data);
}

// POST /api/admin/users（団体作成）
export async function handleAdminCreate(request, env) {
  const a = await requireAdmin(request, env);
  if (a.error === 'auth') return fail('ログインしてください。', 401);
  if (a.error) return fail('管理者権限が必要です。', 403);
  const b = await readJson(request);
  const name = asString(b?.name).trim();
  const account = asString(b?.account_name).trim();
  const contactEmail = asString(b?.contact_email).trim();
  const contactPhone = asString(b?.contact_phone).trim();
  const password = typeof b?.password === 'string' ? b.password : '';
  const errors = {};
  if (!name) errors.name = ['団体名を入力してください。'];
  else if (name.length > 255) errors.name = ['団体名は255文字以内で入力してください。'];
  if (!account) errors.account_name = ['アカウント名を入力してください。'];
  else if (account.length > 255) errors.account_name = ['アカウント名は255文字以内で入力してください。'];
  if (contactEmail && !isEmail(contactEmail)) errors.contact_email = ['連絡用メールが正しくありません。'];
  if (contactPhone.length > 20) errors.contact_phone = ['連絡用電話は20文字以内で入力してください。'];
  if (!password) errors.password = ['パスワードを入力してください。'];
  else if (password.length < 4) errors.password = ['パスワードは4文字以上で入力してください。'];
  if (Object.keys(errors).length) return fail('入力に誤りがあります。', 422, errors);
  const dup = await env.DB.prepare('SELECT id FROM users WHERE account_name = ?').bind(account).first();
  if (dup) return fail('そのアカウント名は既に使われています。', 422, { account_name: ['既に使われています。'] });
  const r = await env.DB.prepare(
    'INSERT INTO users (name, account_name, contact_email, contact_phone, password_hash, ad_enabled, is_admin) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(
      name,
      account,
      contactEmail || null,
      contactPhone || null,
      await hashPassword(password),
      b?.ad_enabled === false ? 0 : 1,
      b?.is_admin === true ? 1 : 0
    )
    .run();
  const user = await env.DB.prepare(
    'SELECT id, name, account_name, contact_email, contact_phone, ad_enabled, is_admin FROM users WHERE id = ?'
  )
    .bind(r.meta.last_row_id)
    .first();
  user.ad_enabled = !!user.ad_enabled;
  user.is_admin = !!user.is_admin;
  return json({ success: true, data: user }, 201);
}

// PATCH /api/admin/users/:id（団体編集：名前・アカウント名・連絡先・広告ON/OFF）
export async function handleAdminUpdate(request, env, id) {
  const a = await requireAdmin(request, env);
  if (a.error === 'auth') return fail('ログインしてください。', 401);
  if (a.error) return fail('管理者権限が必要です。', 403);
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!user) return fail('団体が見つかりません。', 404);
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
        .bind(v, id)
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
  if (b?.ad_enabled !== undefined) patch.ad_enabled = b.ad_enabled ? 1 : 0;
  if (Object.keys(errors).length) return fail('入力に誤りがあります。', 422, errors);
  if (Object.keys(patch).length) {
    const sets = Object.keys(patch).map((k) => `${k} = ?`).join(', ');
    await env.DB.prepare(`UPDATE users SET ${sets}, updated_at = ? WHERE id = ?`)
      .bind(...Object.values(patch), new Date().toISOString(), id)
      .run();
  }
  const fresh = await env.DB.prepare(
    'SELECT id, name, account_name, contact_email, contact_phone, ad_enabled, is_admin FROM users WHERE id = ?'
  )
    .bind(id)
    .first();
  fresh.ad_enabled = !!fresh.ad_enabled;
  fresh.is_admin = !!fresh.is_admin;
  return ok(fresh);
}

// DELETE /api/admin/users/:id（団体削除：名簿・部屋・履歴・セッションも掃除）
export async function handleAdminDestroy(request, env, id) {
  const a = await requireAdmin(request, env);
  if (a.error === 'auth') return fail('ログインしてください。', 401);
  if (a.error) return fail('管理者権限が必要です。', 403);
  if (Number(id) === a.user.id) return fail('自分自身は削除できません。', 422);
  const user = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(id).first();
  if (!user) return fail('団体が見つかりません。', 404);
  const batch = [
    env.DB.prepare('DELETE FROM court_members WHERE user_id = ?').bind(id),
    env.DB.prepare('DELETE FROM court_states WHERE user_id = ?').bind(id),
    env.DB.prepare('DELETE FROM court_snapshots WHERE user_id = ?').bind(id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id),
  ];
  await env.DB.batch(batch);
  return json({ success: true });
}

// POST /api/admin/users/:id/password（管理者が新パスワードを直接設定）
export async function handleAdminPassword(request, env, id) {
  const a = await requireAdmin(request, env);
  if (a.error === 'auth') return fail('ログインしてください。', 401);
  if (a.error) return fail('管理者権限が必要です。', 403);
  const user = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(id).first();
  if (!user) return fail('団体が見つかりません。', 404);
  const b = await readJson(request);
  const password = typeof b?.password === 'string' ? b.password : '';
  if (!password || password.length < 4) {
    return fail('パスワードは4文字以上で入力してください。', 422, { password: ['4文字以上で入力してください。'] });
  }
  await env.DB.prepare('UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?')
    .bind(await hashPassword(password), new Date().toISOString(), id)
    .run();
  // 乗っ取り時の巻き戻し用に、その団体の全セッションを無効化する
  await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run();
  return json({ success: true });
}

// GET /api/admin/users/:id/members（名簿代行：参照）
export async function handleAdminMembers(request, env, id) {
  const a = await requireAdmin(request, env);
  if (a.error === 'auth') return fail('ログインしてください。', 401);
  if (a.error) return fail('管理者権限が必要です。', 403);
  const user = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(id).first();
  if (!user) return fail('団体が見つかりません。', 404);
  return ok(await memberList(env, Number(id)));
}

// POST /api/admin/users/:id/members（名簿代行：追加）
export async function handleAdminMemberStore(request, env, id) {
  const a = await requireAdmin(request, env);
  if (a.error === 'auth') return fail('ログインしてください。', 401);
  if (a.error) return fail('管理者権限が必要です。', 403);
  const user = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(id).first();
  if (!user) return fail('団体が見つかりません。', 404);
  const b = await readJson(request);
  const name = asString(b?.name).trim();
  const lineName = asString(b?.line_name).trim();
  const errors = {};
  if (!name) errors.name = ['名前を入力してください。'];
  else if (name.length > 50) errors.name = ['名前は50文字以内で入力してください。'];
  if (lineName.length > 50) errors.line_name = ['LINE名は50文字以内で入力してください。'];
  if (Object.keys(errors).length) return fail('入力に誤りがあります。', 422, errors);
  const mx = await env.DB.prepare('SELECT MAX(sort_order) AS m FROM court_members WHERE user_id = ?').bind(id).first();
  const r = await env.DB.prepare(
    'INSERT INTO court_members (user_id, name, line_name, sort_order, is_active) VALUES (?, ?, ?, ?, 1)'
  )
    .bind(id, name, lineName || null, (mx?.m ?? -1) + 1)
    .run();
  const member = await env.DB.prepare(
    'SELECT id, name, line_name, sort_order, is_active, join_count FROM court_members WHERE id = ?'
  )
    .bind(r.meta.last_row_id)
    .first();
  member.is_active = !!member.is_active;
  return json({ success: true, data: member }, 201);
}

// PATCH /api/admin/users/:id/members/:mid（名簿代行：修正）
export async function handleAdminMemberUpdate(request, env, id, mid) {
  const a = await requireAdmin(request, env);
  if (a.error === 'auth') return fail('ログインしてください。', 401);
  if (a.error) return fail('管理者権限が必要です。', 403);
  const m = await env.DB.prepare('SELECT * FROM court_members WHERE id = ?').bind(mid).first();
  if (!m || m.user_id !== Number(id)) return fail('見つかりません。', 404);
  const b = await readJson(request);
  const patch = {};
  const errors = {};
  if (b?.name !== undefined) {
    const v = asString(b.name).trim();
    if (!v) errors.name = ['名前を入力してください。'];
    else if (v.length > 50) errors.name = ['名前は50文字以内で入力してください。'];
    else patch.name = v;
  }
  if (b?.line_name !== undefined) {
    const v = asString(b.line_name).trim();
    if (v.length > 50) errors.line_name = ['LINE名は50文字以内で入力してください。'];
    else patch.line_name = v || null;
  }
  if (b?.is_active !== undefined) patch.is_active = b.is_active ? 1 : 0;
  if (Object.keys(errors).length) return fail('入力に誤りがあります。', 422, errors);
  if (Object.keys(patch).length) {
    const sets = Object.keys(patch).map((k) => `${k} = ?`).join(', ');
    await env.DB.prepare(`UPDATE court_members SET ${sets}, updated_at = ? WHERE id = ?`)
      .bind(...Object.values(patch), new Date().toISOString(), mid)
      .run();
  }
  const fresh = await env.DB.prepare(
    'SELECT id, name, line_name, sort_order, is_active, join_count FROM court_members WHERE id = ?'
  )
    .bind(mid)
    .first();
  fresh.is_active = !!fresh.is_active;
  return ok(fresh);
}

// DELETE /api/admin/users/:id/members/:mid（名簿代行：削除）
export async function handleAdminMemberDestroy(request, env, id, mid) {
  const a = await requireAdmin(request, env);
  if (a.error === 'auth') return fail('ログインしてください。', 401);
  if (a.error) return fail('管理者権限が必要です。', 403);
  const m = await env.DB.prepare('SELECT user_id FROM court_members WHERE id = ?').bind(mid).first();
  if (!m || m.user_id !== Number(id)) return fail('見つかりません。', 404);
  await env.DB.prepare('DELETE FROM court_members WHERE id = ?').bind(mid).run();
  return json({ success: true });
}
