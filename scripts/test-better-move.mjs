// Node test of src/better-move.ts („Zkus to lépe“): which positions are offered, which move is
// good enough, and the panel of the states without a position. Run: npm run test:better-move
import './ts-hooks.mjs';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';

const B = await import('../src/better-move.ts');
const { winningChances } = await import('../src/feedback.ts');

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
let passed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed++;
  } catch (e) {
    console.error(`FAIL ${name}\n`, e);
    process.exitCode = 1;
  }
};

/** A 16-ply game; `glyphs` maps ply → [glyph, eval after]; every other ply keeps the eval before it. */
const SANS = ['a3', 'a6', 'b3', 'b6', 'c3', 'c6', 'd3', 'd6', 'e3', 'e6', 'f3', 'f6', 'g3', 'g6', 'h3', 'h6'];
function game(marks, humanColor = 'w') {
  let cp = 0;
  const plies = SANS.map((_, i) => {
    const m = marks[i];
    if (m) cp = m[1];
    return { glyph: m ? m[0] : null, betterSan: null, evalCp: cp, bestSan: null };
  });
  return { startFen: START, sans: SANS, plies, startEvalCp: 0, startBestSan: 'e4', humanColor };
}
const plyList = (record) => B.selectPositions(record).map((p) => p.ply);

await test('only the player’s ? and ??, the biggest loss first', () => {
  const marks = { 0: ['?!', -60], 1: ['??', 300], 2: ['?', 100], 4: ['??', -300], 5: ['?', 0], 6: ['!', 0], 8: ['?', -150] };
  // white: ply 2 (300 → 100), ply 4 (100 → -300), ply 8 (0 → -150)
  assert.deepEqual(plyList(game(marks)), [4, 2, 8]);
  assert.deepEqual(plyList(game(marks, 'b')), [1, 5]);
});

await test('at most five, equal losses keep the order of the game', () => {
  const marks = {};
  for (let i = 0; i < 14; i += 2) {
    marks[i] = ['??', -400];
    marks[i + 1] = ['?', 0];
  }
  assert.deepEqual(plyList(game(marks)), [0, 2, 4, 6, 8]);
});

await test('no mistakes, no colour → nothing to offer', () => {
  assert.deepEqual(plyList(game({ 0: ['?!', -60], 2: ['!', 0] })), []);
  assert.deepEqual(plyList(game({ 0: ['??', -400] }, null)), []);
});

await test('a game saved by an older version is not analysed yet (and has nothing remembered)', () => {
  const old = { startFen: START, sans: ['e4', 'e5'], plies: [null, { glyph: '?', betterSan: 'c5' }], humanColor: 'b' };
  assert.equal(B.isAnalysed(old), false);
  assert.equal(B.isAnalysed(game({})), true);
  assert.deepEqual(B.selectPositions(old), []);
  assert.deepEqual(B.solvedPlies(old), []);
  assert.deepEqual(B.solvedPlies({ betterSolved: 'nonsense' }), []);
  assert.deepEqual(B.solvedPlies({ betterSolved: [2, -1, 'x', 4] }), [2, 4]);
});

await test('the threshold: half of the smallest marked mistake', () => {
  assert.equal(B.BETTER_MAX_CHANCE_LOSS, 0.05);
  assert.ok(winningChances(25) - winningChances(0) < 0.05 && winningChances(30) - winningChances(0) > 0.05);
  assert.equal(B.isAsGood(30, 30), true);
  assert.equal(B.isAsGood(30, 90), true); // better than the stored best
  assert.equal(B.isAsGood(30, 8), true);
  assert.equal(B.isAsGood(30, -10), false);
  assert.equal(B.isAsGood(900, 750), true); // clearly won either way
  assert.equal(B.isAsGood(900, 300), false);
  assert.equal(B.isAsGood(9999, 900), false); // a mate was there
  assert.equal(B.isAsGood(9999, 9997), true);
  assert.equal(B.isAsGood(9999, 9990), false);
  assert.equal(B.isAsGood(9998, 900), false); // mate in 3: still to be found
  assert.equal(B.isAsGood(9997, 900), true); // mate in 4: a clear win is enough
});

await test('a long mate: moves that clearly win are accepted', async () => {
  // Black to move, K+P against K; the scores are those of a depth 12 search (one line sees the mate).
  const startFen = '8/8/4k3/8/8/2K5/5p2/8 b - - 0 1';
  const after = (san) => {
    const chess = new Chess(startFen);
    chess.move(san);
    return chess.fen().split(' ')[0];
  };
  const table = { [after('Kd6')]: -9991, [after('Kf6')]: -627, [after('f1=R')]: -493, [after('Kf7')]: 0 };
  const judge = (san) => B.judgeAttempt({ startFen, prefix: [], san, gameSan: 'Kd7', bestSan: 'Kd6' }, fake(table));
  assert.deepEqual(await judge('Kf6'), { good: true, best: false });
  assert.deepEqual(await judge('f1=R'), { good: true, best: false });
  assert.deepEqual(await judge('Kf7'), { good: false, best: false });
  assert.deepEqual(await judge('f1=N'), { good: false, best: false }); // a draw at once
});

/** A fake engine: scores by the piece placement after the move, from the opponent's side to move. */
function fake(scores, asked = []) {
  return async (fen) => {
    asked.push(fen);
    const key = Object.keys(scores).find((k) => fen.startsWith(k));
    assert.ok(key !== undefined, `unexpected position ${fen}`);
    return scores[key] === null ? null : [{ multipv: 1, scoreCp: scores[key], pv: ['a7a6'] }];
  };
}
const AFTER = {
  e4: 'rnbqkbnr/pppppppp/8/8/4P3/',
  d4: 'rnbqkbnr/pppppppp/8/8/3P4/',
  a4: 'rnbqkbnr/pppppppp/8/8/P7/',
};
const attempt = (san, extra = {}) => ({ startFen: START, prefix: [], san, gameSan: 'g4', bestSan: 'e4', ...extra });
const scores = { [AFTER.e4]: -30, [AFTER.d4]: -20, [AFTER.a4]: 60 };

await test('the engine’s move and an equally good one are accepted', async () => {
  assert.deepEqual(await B.judgeAttempt(attempt('e4'), fake(scores)), { good: true, best: true });
  assert.deepEqual(await B.judgeAttempt(attempt('d4'), fake(scores)), { good: true, best: false });
});

await test('a worse move and the mistake from the game are rejected', async () => {
  assert.deepEqual(await B.judgeAttempt(attempt('a4'), fake(scores)), { good: false, best: false });
  const asked = [];
  assert.deepEqual(await B.judgeAttempt(attempt('g4'), fake(scores, asked)), { good: false, best: false });
  assert.equal(asked.length, 0);
});

await test('without an answer from the engine nothing is accepted', async () => {
  assert.equal(await B.judgeAttempt(attempt('d4'), fake({ [AFTER.e4]: null })), null);
  assert.equal(await B.judgeAttempt(attempt('d4'), fake({ [AFTER.e4]: -30, [AFTER.d4]: null })), null);
  assert.equal(await B.judgeAttempt(attempt('d4', { bestSan: null }), async () => null), null);
});

await test('a second mate is as good as the first; a finished game needs no engine', async () => {
  const startFen = '6k1/5ppp/8/8/8/8/8/RR4K1 w - - 0 1';
  const none = async () => assert.fail('no search for a mate');
  assert.deepEqual(await B.judgeAttempt({ startFen, prefix: [], san: 'Rb8#', gameSan: 'Kf1', bestSan: 'Ra8#' }, none), { good: true, best: false });
});

await test('states without a position say what is going on', () => {
  const base = { engine: 'ready', side: 'w', number: 1, count: 1, solved: 0, total: 0, wrong: 0, hinted: false, gameSan: 'g4', bestSan: 'e4', foundBest: false };
  for (const phase of ['two', 'unknown', 'none', 'allSolved', 'analysing', 'summary', 'engine']) {
    const v = B.betterView({ ...base, phase });
    assert.ok(v.message.length > 20, phase);
    assert.equal(v.buttons.at(-1).action, 'close', phase);
  }
  assert.match(B.betterView({ ...base, phase: 'try', engine: 'failed' }).message, /žádný neuznám/);
  const actions = (extra) => B.betterView({ ...base, phase: 'try', ...extra }).buttons.map((b) => b.action).join();
  assert.equal(actions({ wrong: 1 }), 'close');
  assert.equal(actions({ wrong: 2 }), 'hint,close');
  assert.equal(actions({ wrong: 2, hinted: true }), 'solution,close');
  assert.ok(!B.betterView({ ...base, phase: 'try', wrong: 2 }).message.includes('e4'), 'the best move is not given away');
});

console.log(`better-move: ${passed} passed${process.exitCode ? ' (with failures)' : ''}`);
