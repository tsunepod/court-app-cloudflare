// 振り分けエンジンの回帰テスト：public/index.html のインラインスクリプトを
// Nodeのvmでそのまま実行する（新規ライブラリなし）。乱数はseed固定。
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let ctx;
let documentStub;
let rngState = 1;

const reseed = (s) => {
  rngState = s >>> 0 || 1;
};
const nextRandom = () => {
  rngState ^= rngState << 13;
  rngState >>>= 0;
  rngState ^= rngState >> 17;
  rngState ^= rngState << 5;
  rngState >>>= 0;
  return rngState / 4294967296;
};

function makeEl() {
  return {
    value: '',
    textContent: '',
    innerHTML: '',
    className: '',
    style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    appendChild() {},
    addEventListener() {},
    scrollIntoView() {},
    querySelectorAll() { return []; },
  };
}

before(() => {
  const html = readFileSync(join(root, 'public/index.html'), 'utf8');
  const appJs = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => m[1])
    .find((b) => b.includes('function assignCourts'));
  assert.ok(appJs, 'assignCourtsを含むスクリプトがない');
  const elements = {};
  documentStub = {
    getElementById(id) { return (elements[id] ??= makeEl()); },
    createElement() { return makeEl(); },
    querySelectorAll() { return []; },
    addEventListener() {},
  };
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    document: documentStub,
    window: { addEventListener() {}, scrollTo() {} },
    fetch: async () => ({ ok: false, json: async () => ({ success: false }) }),
    setTimeout: () => 0,
    setInterval: () => 0,
    __nextRandom: nextRandom,
  };
  sandbox.globalThis = sandbox;
  ctx = vm.createContext(sandbox);
  vm.runInContext('Math.random = __nextRandom;', ctx);
  vm.runInContext(appJs, ctx, { filename: 'index-inline.js' });
});

const run = (code) => vm.runInContext(code, ctx);

function simulate({ players, courts, rounds, seed }) {
  reseed(seed);
  run('resetAll();');
  run('v2courtMode = \'manual\';');
  documentStub.getElementById('playerCount').value = String(players);
  documentStub.getElementById('courtCount').value = String(courts);
  const hist = [];
  for (let r = 0; r < rounds; r++) {
    run('assignCourts();');
    const entry = JSON.parse(run('JSON.stringify(assignmentHistory[0])'));
    assert.ok(entry && entry.courtAssignments, `round ${r} の割当に失敗`);
    hist.unshift(entry);
  }
  return hist;
}

// ページの getCurrentPairs と同一規則
function pairsOf(entry) {
  const flat = entry.courtAssignments.flat();
  const out = [];
  for (let i = 0; i < entry.courtCount; i++) {
    const s = i * 4;
    out.push([flat[s], flat[s + 1]].sort((x, y) => x - y).join('-'));
    out.push([flat[s + 2], flat[s + 3]].sort((x, y) => x - y).join('-'));
  }
  return out;
}

function hasConsecutiveBye(hist) {
  for (let i = 0; i + 1 < hist.length; i++) {
    const a = new Set(hist[i].restingPlayers || []);
    if ((hist[i + 1].restingPlayers || []).some((p) => a.has(p))) return true;
  }
  return false;
}

function hasAdjacentRepeat(hist) {
  for (let i = 0; i + 1 < hist.length; i++) {
    const a = new Set(pairsOf(hist[i]));
    if (pairsOf(hist[i + 1]).some((p) => a.has(p))) return true;
  }
  return false;
}

function maxPairFreq(hist) {
  const freq = {};
  for (const e of hist) for (const p of pairsOf(e)) freq[p] = (freq[p] || 0) + 1;
  return Math.max(...Object.values(freq));
}

describe('pairing', () => {
  it('7人1面x10R：連続休みなし・連続ペア再発なし・最多2回以下', () => {
    for (const seed of [11, 22, 33]) {
      const hist = simulate({ players: 7, courts: 1, rounds: 10, seed });
      assert.equal(hasConsecutiveBye(hist), false, `seed=${seed} で連続休み`);
      assert.equal(hasAdjacentRepeat(hist), false, `seed=${seed} で連続ペア再発`);
      assert.ok(maxPairFreq(hist) <= 2, `seed=${seed} の最多出現が3回以上`);
    }
  });

  it('14人2面x15R：連続休みなし・連続ペア再発なし', () => {
    for (const seed of [11, 22]) {
      const hist = simulate({ players: 14, courts: 2, rounds: 15, seed });
      assert.equal(hasConsecutiveBye(hist), false, `seed=${seed} で連続休み`);
      assert.equal(hasAdjacentRepeat(hist), false, `seed=${seed} で連続ペア再発`);
    }
  });

  it('12人3面x10R：連続休みなし・連続ペア再発なし', () => {
    for (const seed of [11, 22]) {
      const hist = simulate({ players: 12, courts: 3, rounds: 10, seed });
      assert.equal(hasConsecutiveBye(hist), false, `seed=${seed} で連続休み`);
      assert.equal(hasAdjacentRepeat(hist), false, `seed=${seed} で連続ペア再発`);
    }
  });

  it('pairCountsは割当で増え・状態に同期され・リセットで消える', () => {
    reseed(11);
    run('resetAll();');
    run('v2courtMode = \'manual\';');
    documentStub.getElementById('playerCount').value = '7';
    documentStub.getElementById('courtCount').value = '1';
    run('assignCourts();');
    assert.ok(run('Object.keys(pairCounts).length') > 0, '割当後にpairCountsが空');
    const saved = run('collectState()');
    assert.ok(saved.pairCounts && Object.keys(saved.pairCounts).length > 0, 'collectStateにpairCountsがない');
    run('resetAll();');
    assert.equal(run('Object.keys(pairCounts).length'), 0, 'リセットでpairCountsが消えない');
  });
});
