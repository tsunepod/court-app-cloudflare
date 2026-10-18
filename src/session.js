// セッション（ログイン状態）の確認。Cookie→sessions→usersをたどる。
import { parseCookies, SESSION_COOKIE, nowSec } from './util.js';
import { tokenHash } from './crypto.js';

export function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    account_name: row.account_name,
    contact_email: row.contact_email ?? null,
    contact_phone: row.contact_phone ?? null,
    ad_enabled: !!row.ad_enabled,
    is_admin: !!row.is_admin,
  };
}

// ログイン中なら {session, user}、違えば null
export async function getSession(request, env) {
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const hash = await tokenHash(token);
  const row = await env.DB.prepare(
    `SELECT s.id AS sid, s.expires_at, u.* FROM sessions s
     JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`
  )
    .bind(hash)
    .first();
  if (!row) return null;
  if (row.expires_at <= nowSec()) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(row.sid).run();
    return null;
  }
  return { sessionId: row.sid, user: publicUser(row), raw: row };
}

export async function requireAuth(request, env) {
  const s = await getSession(request, env);
  if (!s) return { error: true, user: null };
  return { error: false, user: s.user, sessionId: s.sessionId };
}

export async function requireAdmin(request, env) {
  const s = await getSession(request, env);
  if (!s) return { error: 'auth', user: null };
  if (!s.user.is_admin) return { error: 'forbidden', user: null };
  return { error: null, user: s.user, sessionId: s.sessionId };
}
