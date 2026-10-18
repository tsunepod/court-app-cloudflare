// 回帰テスト：WorkersのPBKDF2上限（10万回）を超えないこと＋照合の往復
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ITERATIONS, hashPassword, verifyPassword, newToken, tokenHash } from '../src/crypto.js';

describe('crypto', () => {
  it('繰り返し回数はWorkersの上限（10万回）以下', () => {
    assert.ok(ITERATIONS <= 100000, `ITERATIONS=${ITERATIONS}`);
  });

  it('ハッシュ化→照合が往復する', async () => {
    const h = await hashPassword('pass1234');
    assert.ok(h.startsWith(`pbkdf2$${ITERATIONS}$`));
    assert.equal(await verifyPassword('pass1234', h), true);
    assert.equal(await verifyPassword('wrong', h), false);
  });

  it('トークンのハッシュは64文字の16進数', async () => {
    const t = newToken();
    assert.match(await tokenHash(t), /^[0-9a-f]{64}$/);
  });
});
