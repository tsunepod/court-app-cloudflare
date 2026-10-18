// court-app Cloudflare Worker：API＋静的配信の入口
import { json } from './util.js';
import { APP_VERSION } from './version.js';
import { handleRegister, handleLogin, handleLogout, handleMe } from './auth.js';
import {
  handleStateShow,
  handleStateStore,
  handleUndo,
  handleReset,
  handleMembers,
  handleMemberStore,
  handleMemberUpdate,
  handleMemberDestroy,
  handleParticipated,
} from './court.js';
import { handleAnonShow, handleAnonStore } from './anon.js';
import {
  handleAdminList,
  handleAdminCreate,
  handleAdminUpdate,
  handleAdminDestroy,
  handleAdminPassword,
  handleAdminMembers,
  handleAdminMemberStore,
  handleAdminMemberUpdate,
  handleAdminMemberDestroy,
} from './admin.js';
import { handleGroupShow, handleGroupUpdate, handleGroupPassword } from './group.js';

// 旧URL転送（ブックマーク・QR互換）。末尾/付きも受け付ける
const REDIRECTS = {
  '/court-app-v2': '/',
  '/court-assignment': '/',
  '/dashboard': '/',
  '/court-readme': '/court-manual',
};

// きれいなURL→実ファイル
const STATIC_ROUTES = {
  '/login': '/login.html',
  '/register': '/register.html',
  '/admin': '/admin.html',
  '/group/edit': '/group.html',
  '/court-manual': '/court-manual.html',
  '/court-disclaimer': '/court-disclaimer.html',
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = request.method.toUpperCase();
    const secure = url.protocol === 'https:';

    // 疎通確認用（versionは公開版。画面が古いままかどうかの判定に使う）
    if (path === '/api/health') {
      return json({ success: true, service: 'court-app', version: APP_VERSION });
    }

    // きれいなURL→実ファイルの対応（/login・/register維持、/admin・/group/edit・静的頁）
    // ASSETSにはURLで渡す（Requestで渡すと転送応答が返る場合がある）
    if (method === 'GET' && STATIC_ROUTES[path]) {
      return env.ASSETS.fetch(new URL(STATIC_ROUTES[path], url.origin));
    }

    if (REDIRECTS[path]) {
      return Response.redirect(new URL(REDIRECTS[path], url.origin), 301);
    }

    // 認証
    if (path === '/api/register' && method === 'POST') return handleRegister(request, env);
    if (path === '/api/login' && method === 'POST') return handleLogin(request, env, secure);
    if (path === '/api/logout' && method === 'POST') return handleLogout(request, env, secure);
    if (path === '/api/me' && method === 'GET') return handleMe(request, env);

    // 匿名モード（認証なし）
    if (path === '/api/anon/state' && method === 'GET') return handleAnonShow(request, env, url);
    if (path === '/api/anon/state' && method === 'POST') return handleAnonStore(request, env);

    // 会員モード（VPS版と同URL）
    if (path === '/api/court-v2/state' && method === 'GET') return handleStateShow(request, env, url);
    if (path === '/api/court-v2/state' && method === 'POST') return handleStateStore(request, env);
    if (path === '/api/court-v2/undo' && method === 'POST') return handleUndo(request, env);
    if (path === '/api/court-v2/reset' && method === 'POST') return handleReset(request, env);
    if (path === '/api/court-v2/members' && method === 'GET') return handleMembers(request, env);
    if (path === '/api/court-v2/members' && method === 'POST') return handleMemberStore(request, env);
    if (path === '/api/court-v2/members/participated' && method === 'POST') return handleParticipated(request, env);
    let m = path.match(/^\/api\/court-v2\/members\/(\d+)$/);
    if (m && method === 'PATCH') return handleMemberUpdate(request, env, Number(m[1]));
    if (m && method === 'DELETE') return handleMemberDestroy(request, env, Number(m[1]));

    // 団体設定（本人）
    if (path === '/api/group' && method === 'GET') return handleGroupShow(request, env);
    if (path === '/api/group' && method === 'PATCH') return handleGroupUpdate(request, env);
    if (path === '/api/group/password' && method === 'POST') return handleGroupPassword(request, env);

    // 管理（管理者のみ）
    if (path === '/api/admin/users' && method === 'GET') return handleAdminList(request, env);
    if (path === '/api/admin/users' && method === 'POST') return handleAdminCreate(request, env);
    m = path.match(/^\/api\/admin\/users\/(\d+)$/);
    if (m && method === 'PATCH') return handleAdminUpdate(request, env, Number(m[1]));
    if (m && method === 'DELETE') return handleAdminDestroy(request, env, Number(m[1]));
    m = path.match(/^\/api\/admin\/users\/(\d+)\/password$/);
    if (m && method === 'POST') return handleAdminPassword(request, env, Number(m[1]));
    m = path.match(/^\/api\/admin\/users\/(\d+)\/members$/);
    if (m && method === 'GET') return handleAdminMembers(request, env, Number(m[1]));
    if (m && method === 'POST') return handleAdminMemberStore(request, env, Number(m[1]));
    m = path.match(/^\/api\/admin\/users\/(\d+)\/members\/(\d+)$/);
    if (m && method === 'PATCH') return handleAdminMemberUpdate(request, env, Number(m[1]), Number(m[2]));
    if (m && method === 'DELETE') return handleAdminMemberDestroy(request, env, Number(m[1]), Number(m[2]));

    // 未対応APIは404（JSON）
    if (path.startsWith('/api/')) {
      return json({ success: false, message: 'Not found' }, 404);
    }
    // 静的ファイルは Static Assets が配信する。存在しない頁は404頁を返す
    const res = await env.ASSETS.fetch(request);
    if (method === 'GET' && res.status === 404) {
      const notFound = await env.ASSETS.fetch(new URL('/404.html', url.origin));
      return new Response(await notFound.text(), {
        status: 404,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    return res;
  },
};
