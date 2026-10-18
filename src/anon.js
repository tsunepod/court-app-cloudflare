// 匿名モードのAPI（認証なし）。全体で1部屋を共有し、user_id=0に保存する。
// undo・resetは付けない（現行通り）。
import { fail, readJson } from './util.js';

const ANON_ROOM = 0;

function parseState(text) {
  try {
    const v = JSON.parse(text ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

// GET /api/anon/state[?version=]
export async function handleAnonShow(request, env, url) {
  const row = await env.DB.prepare('SELECT state, version FROM court_states WHERE user_id = ?')
    .bind(ANON_ROOM)
    .first();
  if (!row) {
    return new Response(JSON.stringify({ success: true, data: null }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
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

// POST /api/anon/state
export async function handleAnonStore(request, env) {
  const b = await readJson(request);
  if (!b || typeof b.state !== 'object' || b.state === null || Array.isArray(b.state)) {
    return fail('stateは必須です。', 422, { state: ['stateは必須です。'] });
  }
  const current = await env.DB.prepare('SELECT version FROM court_states WHERE user_id = ?')
    .bind(ANON_ROOM)
    .first();
  const version = (current?.version ?? 0) + 1;
  await env.DB.prepare(
    `INSERT INTO court_states (user_id, state, version) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET state = excluded.state, version = excluded.version, updated_at = ?`
  )
    .bind(ANON_ROOM, JSON.stringify(b.state), version, new Date().toISOString())
    .run();
  return new Response(JSON.stringify({ success: true, data: { state: b.state, version } }), {
    headers: { 'Content-Type': 'application/json' },
  });
}
