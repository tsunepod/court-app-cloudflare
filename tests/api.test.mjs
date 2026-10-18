// WorkerのAPI通しテスト（D1をNode内蔵のSQLiteで模擬。新規ライブラリなし）
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import worker from '../src/index.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let db;
let env;

function stmt(sql) {
  const q = db.prepare(sql);
  const bound = (params) => ({
    first: () => q.get(...params) ?? null,
    all: () => ({ results: q.all(...params) }),
    run: () => ({ meta: { last_row_id: Number(q.run(...params).lastInsertRowid) } }),
  });
  return { bind: (...params) => bound(params), ...bound([]) };
}

async function call(method, path, body, cookie) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers['Cookie'] = cookie;
  const res = await worker.fetch(
    new Request(`https://test${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
    env
  );
  let data;
  try {
    data = JSON.parse(await res.text());
  } catch {
    data = null;
  }
  return { status: res.status, data, setCookie: res.headers.get('Set-Cookie'), location: res.headers.get('Location') };
}

const cookieOf = (r) => (r.setCookie || '').split(';')[0];

describe('api', () => {
  let cookie;
  let memberId;

  before(() => {
    db = new DatabaseSync(':memory:');
    db.exec(readFileSync(join(root, 'schema.sql'), 'utf8'));
    env = {
      DB: { prepare: (sql) => stmt(sql), batch: async (list) => Promise.all(list.map((s) => s.run())) },
      // 静的配信の模擬：/はindex、既知ファイルは200、それ以外は404
      ASSETS: {
        fetch: async (req) => {
          const p = new URL(req.url || req).pathname;
          if (p === '/') return new Response('index');
          if (
            ['/404.html', '/login.html', '/register.html', '/admin.html', '/group.html', '/court-manual.html', '/court-disclaimer.html'].includes(p)
          )
            return new Response('page:' + p);
          return new Response('no', { status: 404 });
        },
      },
    };
  });

  it('きれいなURL→実ファイルと404頁', async () => {
    const raw = async (path) => {
      const res = await worker.fetch(new Request(`https://test${path}`), env);
      return { status: res.status, text: await res.text() };
    };
    for (const [url, file] of [
      ['/login', '/login.html'],
      ['/register', '/register.html'],
      ['/admin', '/admin.html'],
      ['/group/edit', '/group.html'],
      ['/court-manual', '/court-manual.html'],
      ['/court-disclaimer', '/court-disclaimer.html'],
    ]) {
      const r = await raw(url);
      assert.equal(r.status, 200);
      assert.equal(r.text, 'page:' + file);
    }
    const miss = await raw('/no-such-page');
    assert.equal(miss.status, 404);
    assert.equal(miss.text, 'page:/404.html');
    const apiMiss = await call('GET', '/api/nope');
    assert.equal(apiMiss.status, 404);
  });

  it('healthと旧URL転送', async () => {
    const h = await call('GET', '/api/health');
    assert.equal(h.status, 200);
    assert.equal(h.data.success, true);
    assert.match(h.data.version, /^\d{4}-\d{2}-\d{2}\.\d+$/); // 日付.通番の形式
    for (const p of ['/court-app-v2', '/court-assignment', '/dashboard']) {
      const r = await call('GET', p);
      assert.equal(r.status, 301);
      assert.equal(r.location, 'https://test/');
    }
    const r = await call('GET', '/court-readme');
    assert.equal(r.location, 'https://test/court-manual');
  });

  it('登録→重複拒否→人間確認', async () => {
    const base = { name: 'テスト団体', password: 'pass1234', password_confirmation: 'pass1234', human_confirm: true };
    const r = await call('POST', '/api/register', { ...base, account_name: 'test-dantai' });
    assert.equal(r.status, 201);
    assert.equal(r.data.data.ad_enabled, true);
    assert.equal(r.data.data.is_admin, false);
    const dup = await call('POST', '/api/register', { ...base, name: '重複', account_name: 'test-dantai' });
    assert.equal(dup.status, 422);
    const bot = await call('POST', '/api/register', { ...base, account_name: 'bot', website: 'http://spam' });
    assert.equal(bot.status, 422);
    const noCheck = await call('POST', '/api/register', { ...base, account_name: 'nocheck', human_confirm: false });
    assert.equal(noCheck.status, 422);
  });

  it('ログイン→me→試行制限', async () => {
    const r = await call('POST', '/api/login', { account_name: 'test-dantai', password: 'pass1234' });
    assert.equal(r.status, 200);
    assert.ok(r.setCookie);
    cookie = cookieOf(r);
    const me = await call('GET', '/api/me', undefined, cookie);
    assert.equal(me.data.data.account_name, 'test-dantai');
    assert.equal((await call('GET', '/api/me')).status, 401);
    for (let i = 0; i < 5; i++) await call('POST', '/api/login', { account_name: 'test-dantai', password: 'x' });
    assert.equal((await call('POST', '/api/login', { account_name: 'test-dantai', password: 'x' })).status, 429);
  });

  it('state保存・差分・undo・reset', async () => {
    assert.equal((await call('GET', '/api/court-v2/state', undefined, cookie)).data.data, null);
    const s1 = await call('POST', '/api/court-v2/state', { state: { a: 1 } }, cookie);
    assert.equal(s1.data.data.version, 1);
    const un = await call('GET', '/api/court-v2/state?version=1', undefined, cookie);
    assert.equal(un.data.unchanged, true);
    await call('POST', '/api/court-v2/state', { state: { a: 2 } }, cookie);
    const u = await call('POST', '/api/court-v2/undo', {}, cookie);
    assert.equal(u.data.data.state.a, 1);
    assert.equal((await call('POST', '/api/court-v2/undo', {}, cookie)).status, 422);
    await call('POST', '/api/court-v2/state', { state: { courtMode: 'auto', courtCount: 2 } }, cookie);
    await call('POST', '/api/court-v2/reset', {}, cookie);
    const after = await call('GET', '/api/court-v2/state', undefined, cookie);
    assert.equal(after.data.data.state.courtMode, 'auto');
    assert.equal(after.data.data.state.courtCount, 2);
  });

  it('名簿CRUD・参加回数・部屋分離', async () => {
    const add = await call('POST', '/api/court-v2/members', { name: '太郎' }, cookie);
    assert.equal(add.status, 201);
    memberId = add.data.data.id;
    await call('POST', '/api/court-v2/members/participated', { ids: [memberId] }, cookie);
    const list = await call('GET', '/api/court-v2/members', undefined, cookie);
    assert.equal(list.data.data[0].join_count, 1);
    const p = await call('PATCH', `/api/court-v2/members/${memberId}`, { is_active: false }, cookie);
    assert.equal(p.data.data.is_active, false);
    // 別団体の名簿には触れない
    await call('POST', '/api/register', {
      name: 'C',
      account_name: 'c-team',
      password: 'cccc',
      password_confirmation: 'cccc',
      human_confirm: true,
    });
    const lc = await call('POST', '/api/login', { account_name: 'c-team', password: 'cccc' });
    const cross = await call('PATCH', `/api/court-v2/members/${memberId}`, { name: '乗っ取り' }, cookieOf(lc));
    assert.equal(cross.status, 404);
    const del = await call('DELETE', `/api/court-v2/members/${memberId}`, undefined, cookie);
    assert.equal(del.status, 200);
  });

  it('匿名APIは認証なしで使える', async () => {
    assert.equal((await call('GET', '/api/anon/state')).data.data, null);
    const s = await call('POST', '/api/anon/state', { state: { n: 5 } });
    assert.equal(s.data.data.version, 1);
  });

  it('管理APIは管理者のみ', async () => {
    assert.equal((await call('GET', '/api/admin/users', undefined, cookie)).status, 403);
    db.prepare("UPDATE users SET is_admin = 1 WHERE account_name = 'test-dantai'").run();
    const list = await call('GET', '/api/admin/users', undefined, cookie);
    assert.equal(list.data.data.length, 2);
    const c = await call('POST', '/api/admin/users', { name: 'B', account_name: 'b-team', password: 'bbbb' }, cookie);
    assert.equal(c.status, 201);
    const bid = c.data.data.id;
    const off = await call('PATCH', `/api/admin/users/${bid}`, { ad_enabled: false }, cookie);
    assert.equal(off.data.data.ad_enabled, false);
    assert.equal((await call('POST', `/api/admin/users/${bid}/password`, { password: 'newpass' }, cookie)).status, 200);
    const ma = await call('POST', `/api/admin/users/${bid}/members`, { name: '代行太郎' }, cookie);
    assert.equal(ma.status, 201);
    assert.equal((await call('DELETE', `/api/admin/users/${bid}/members/${ma.data.data.id}`, undefined, cookie)).status, 200);
    assert.equal((await call('DELETE', `/api/admin/users/${bid}`, undefined, cookie)).status, 200);
    assert.equal((await call('GET', `/api/admin/users/9999`, undefined, cookie)).status, 404);
  });

  it('団体設定は本人だけ', async () => {
    const g = await call('GET', '/api/group', undefined, cookie);
    assert.equal(g.data.data.account_name, 'test-dantai');
    const u = await call('PATCH', '/api/group', { contact_phone: '090-0000-0000' }, cookie);
    assert.equal(u.data.data.contact_phone, '090-0000-0000');
    const bad = await call(
      'POST',
      '/api/group/password',
      { current_password: '違う', password: 'n1', password_confirmation: 'n1' },
      cookie
    );
    assert.equal(bad.status, 422);
    const pw = await call(
      'POST',
      '/api/group/password',
      { current_password: 'pass1234', password: 'newpass1', password_confirmation: 'newpass1' },
      cookie
    );
    assert.equal(pw.status, 200);
    assert.equal((await call('POST', '/api/logout', {}, cookie)).status, 200);
  });
});
