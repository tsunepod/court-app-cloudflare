// 会員モードのAPI：VPS版 CourtAppV2Controller と同じ契約（URL・応答・状態コード）
// 変更点は1つだけ：履歴記録（court_histories）は移植しない（MIGRATION_PLAN決定）
import { ok, fail, readJson, asString } from './util.js';
import { requireAuth } from './session.js';

const SNAPSHOT_LIMIT = 20;

function parseState(text) {
  try {
    const v = JSON.parse(text ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

async function pushSnapshot(env, userId, stateText, operation) {
  await env.DB.prepare('INSERT INTO court_snapshots (user_id, state, operation) VALUES (?, ?, ?)')
    .bind(userId, stateText, operation ?? null)
    .run();
  // 最新20件だけ残す
  await env.DB.prepare(
    `DELETE FROM court_snapshots WHERE user_id = ? AND id NOT IN
     (SELECT id FROM court_snapshots WHERE user_id = ? ORDER BY id DESC LIMIT ?)`
  )
    .bind(userId, userId, SNAPSHOT_LIMIT)
    .run();
}

async function memberList(env, userId) {
  const r = await env.DB.prepare(
    'SELECT id, name, line_name, sort_order, is_active, join_count FROM court_members WHERE user_id = ? ORDER BY sort_order, id'
  )
    .bind(userId)
    .all();
  return (r.results || []).map((m) => ({ ...m, is_active: !!m.is_active }));
}

// GET /api/court-v2/state[?version=]
export async function handleStateShow(request, env, url) {
  const { error, user } = await requireAuth(request, env);
  if (error) return fail('ログインしてください。', 401);
  const row = await env.DB.prepare('SELECT state, version FROM court_states WHERE user_id = ?')
    .bind(user.id)
    .first();
  if (!row) return ok(null);
  const cv = url.searchParams.get('version');
  if (cv !== null && Number(cv) === row.version) {
    return new Response(JSON.stringify({ success: true, unchanged: true, version: row.version }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return new Response(
    JSON.stringify({ success: true, unchanged: false, data: { state: parseState(row.state), version: row.version } }),
    { headers: { 'Content-Type': 'application/json' } }
  );
}

// POST /api/court-v2/state
export async function handleStateStore(request, env) {
  const { error, user } = await requireAuth(request, env);
  if (error) return fail('ログインしてください。', 401);
  const b = await readJson(request);
  if (!b || typeof b.state !== 'object' || b.state === null || Array.isArray(b.state)) {
    return fail('stateは必須です。', 422, { state: ['stateは必須です。'] });
  }
  const operation = b.operation != null ? String(b.operation).slice(0, 255) : null;
  const current = await env.DB.prepare('SELECT state, version FROM court_states WHERE user_id = ?')
    .bind(user.id)
    .first();
  if (current) await pushSnapshot(env, user.id, current.state, operation);
  const version = (current?.version ?? 0) + 1;
  const text = JSON.stringify(b.state);
  await env.DB.prepare(
    `INSERT INTO court_states (user_id, state, version) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET state = excluded.state, version = excluded.version, updated_at = ?`
  )
    .bind(user.id, text, version, new Date().toISOString())
    .run();
  return new Response(JSON.stringify({ success: true, data: { state: b.state, version } }), {
    headers: { 'Content-Type': 'application/json' },
  });
}

// POST /api/court-v2/undo
export async function handleUndo(request, env) {
  const { error, user } = await requireAuth(request, env);
  if (error) return fail('ログインしてください。', 401);
  const snap = await env.DB.prepare('SELECT id, state FROM court_snapshots WHERE user_id = ? ORDER BY id DESC LIMIT 1')
    .bind(user.id)
    .first();
  if (!snap) return fail('元に戻せる操作がありません。', 422);
  const current = await env.DB.prepare('SELECT version FROM court_states WHERE user_id = ?').bind(user.id).first();
  const version = (current?.version ?? 0) + 1;
  const state = parseState(snap.state);
  await env.DB.prepare(
    `INSERT INTO court_states (user_id, state, version) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET state = excluded.state, version = excluded.version, updated_at = ?`
  )
    .bind(user.id, JSON.stringify(state), version, new Date().toISOString())
    .run();
  await env.DB.prepare('DELETE FROM court_snapshots WHERE id = ?').bind(snap.id).run();
  return new Response(JSON.stringify({ success: true, data: { state, version } }), {
    headers: { 'Content-Type': 'application/json' },
  });
}

// POST /api/court-v2/reset（設定は維持・全員不参加化・UNDO可能）
export async function handleReset(request, env) {
  const { error, user } = await requireAuth(request, env);
  if (error) return fail('ログインしてください。', 401);
  const current = await env.DB.prepare('SELECT state FROM court_states WHERE user_id = ?').bind(user.id).first();
  const keep = {};
  if (current) {
    const s = parseState(current.state);
    if (s.courtMode === 'manual' || s.courtMode === 'auto') keep.courtMode = s.courtMode;
    const count = Number(s.courtCount);
    if (Number.isInteger(count) && count >= 1 && count <= 3) keep.courtCount = count;
  }
  if (current) {
    await pushSnapshot(env, user.id, current.state, 'reset');
    await env.DB.prepare('DELETE FROM court_states WHERE user_id = ?').bind(user.id).run();
  }
  await env.DB.prepare('UPDATE court_members SET is_active = 0 WHERE user_id = ?').bind(user.id).run();
  if (Object.keys(keep).length) {
    // VPS版は作成時の既定version=1。それに合わせる
    await env.DB.prepare('INSERT INTO court_states (user_id, state, version) VALUES (?, ?, 1)')
      .bind(user.id, JSON.stringify(keep))
      .run();
  }
  return new Response(JSON.stringify({ success: true, data: null }), {
    headers: { 'Content-Type': 'application/json' },
  });
}

// GET /api/court-v2/members
export async function handleMembers(request, env) {
  const { error, user } = await requireAuth(request, env);
  if (error) return fail('ログインしてください。', 401);
  return ok(await memberList(env, user.id));
}

// POST /api/court-v2/members
export async function handleMemberStore(request, env) {
  const { error, user } = await requireAuth(request, env);
  if (error) return fail('ログインしてください。', 401);
  const b = await readJson(request);
  const name = asString(b?.name).trim();
  const lineName = asString(b?.line_name).trim();
  const errors = {};
  if (!name) errors.name = ['名前を入力してください。'];
  else if (name.length > 50) errors.name = ['名前は50文字以内で入力してください。'];
  if (lineName.length > 50) errors.line_name = ['LINE名は50文字以内で入力してください。'];
  if (Object.keys(errors).length) return fail('入力に誤りがあります。', 422, errors);
  const mx = await env.DB.prepare('SELECT MAX(sort_order) AS m FROM court_members WHERE user_id = ?')
    .bind(user.id)
    .first();
  const sort = (mx?.m ?? -1) + 1;
  const r = await env.DB.prepare(
    'INSERT INTO court_members (user_id, name, line_name, sort_order, is_active) VALUES (?, ?, ?, ?, 1)'
  )
    .bind(user.id, name, lineName || null, sort)
    .run();
  const member = await env.DB.prepare(
    'SELECT id, name, line_name, sort_order, is_active, join_count FROM court_members WHERE id = ?'
  )
    .bind(r.meta.last_row_id)
    .first();
  member.is_active = !!member.is_active;
  return new Response(JSON.stringify({ success: true, data: member }), {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
  });
}

// PATCH /api/court-v2/members/:id
export async function handleMemberUpdate(request, env, id) {
  const { error, user } = await requireAuth(request, env);
  if (error) return fail('ログインしてください。', 401);
  const m = await env.DB.prepare('SELECT * FROM court_members WHERE id = ?').bind(id).first();
  if (!m || m.user_id !== user.id) return fail('見つかりません。', 404);
  const b = await readJson(request);
  const patch = {};
  const errors = {};
  if (b?.name !== undefined) {
    const name = asString(b.name).trim();
    if (!name) errors.name = ['名前を入力してください。'];
    else if (name.length > 50) errors.name = ['名前は50文字以内で入力してください。'];
    else patch.name = name;
  }
  if (b?.line_name !== undefined) {
    const ln = asString(b.line_name).trim();
    if (ln.length > 50) errors.line_name = ['LINE名は50文字以内で入力してください。'];
    else patch.line_name = ln || null;
  }
  if (b?.is_active !== undefined) patch.is_active = b.is_active ? 1 : 0;
  if (Object.keys(errors).length) return fail('入力に誤りがあります。', 422, errors);
  if (Object.keys(patch).length) {
    const sets = Object.keys(patch).map((k) => `${k} = ?`).join(', ');
    await env.DB.prepare(`UPDATE court_members SET ${sets}, updated_at = ? WHERE id = ?`)
      .bind(...Object.values(patch), new Date().toISOString(), id)
      .run();
  }
  const fresh = await env.DB.prepare(
    'SELECT id, name, line_name, sort_order, is_active, join_count FROM court_members WHERE id = ?'
  )
    .bind(id)
    .first();
  fresh.is_active = !!fresh.is_active;
  return ok(fresh);
}

// DELETE /api/court-v2/members/:id
export async function handleMemberDestroy(request, env, id) {
  const { error, user } = await requireAuth(request, env);
  if (error) return fail('ログインしてください。', 401);
  const m = await env.DB.prepare('SELECT user_id FROM court_members WHERE id = ?').bind(id).first();
  if (!m || m.user_id !== user.id) return fail('見つかりません。', 404);
  await env.DB.prepare('DELETE FROM court_members WHERE id = ?').bind(id).run();
  return new Response(JSON.stringify({ success: true }), { headers: { 'Content-Type': 'application/json' } });
}

// POST /api/court-v2/members/participated
export async function handleParticipated(request, env) {
  const { error, user } = await requireAuth(request, env);
  if (error) return fail('ログインしてください。', 401);
  const b = await readJson(request);
  const ids = Array.isArray(b?.ids) ? b.ids.filter((v) => Number.isInteger(v)) : null;
  if (!ids) return fail('idsは必須です。', 422, { ids: ['idsは必須です。'] });
  if (ids.length) {
    const marks = ids.map(() => '?').join(',');
    await env.DB.prepare(`UPDATE court_members SET join_count = join_count + 1 WHERE user_id = ? AND id IN (${marks})`)
      .bind(user.id, ...ids)
      .run();
  }
  return new Response(JSON.stringify({ success: true }), { headers: { 'Content-Type': 'application/json' } });
}
