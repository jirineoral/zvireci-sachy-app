// Node test of src/saved-game.ts: what `localStorage['skm.savedGame']` may hold and be
// offered again after a closed page. Run: npm run test:saved-game
import './ts-hooks.mjs';
import assert from 'node:assert/strict';

const { parseSavedGame, readSavedGame, writeSavedGame, SAVED_GAME_KEY, SAVED_GAME_MAX_AGE_MS } = await import('../src/saved-game.ts');

let passed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed++;
  } catch (e) {
    console.error(`FAIL ${name}\n`, e);
    process.exitCode = 1;
  }
};

const NOW = 1_800_000_000_000;
const base = () => ({
  v: 1,
  savedAt: NOW - 1000,
  sans: ['e4', 'e5', 'Nf3'],
  humanColor: 'w',
  twoPlayer: false,
  level: 3,
  undosLeft: 2,
  plies: [null, { glyph: '?!', betterSan: 'd4' }, null],
  opponent: 'had',
  player: 'kuzle',
});
const raw = (o) => JSON.stringify(o);
const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
};

test('a valid game round-trips', () => {
  const g = parseSavedGame(raw(base()), NOW);
  assert.ok(g);
  assert.deepEqual(g.sans, ['e4', 'e5', 'Nf3']);
  assert.equal(g.humanColor, 'w');
  assert.equal(g.level, 3);
  assert.equal(g.undosLeft, 2);
  assert.equal(g.opponent, 'had');
  assert.equal(g.player, 'kuzle');
  assert.equal(g.plies[1].glyph, '?!');
  assert.equal(g.plies.length, 3);
});

test('null, garbage and wrong version give null', () => {
  assert.equal(parseSavedGame(null, NOW), null);
  assert.equal(parseSavedGame('', NOW), null);
  assert.equal(parseSavedGame('{not json', NOW), null);
  assert.equal(parseSavedGame('[]', NOW), null);
  assert.equal(parseSavedGame(raw({ ...base(), v: 2 }), NOW), null);
});

test('illegal move list is rejected', () => {
  assert.equal(parseSavedGame(raw({ ...base(), sans: ['e4', 'e4'] }), NOW), null);
  assert.equal(parseSavedGame(raw({ ...base(), sans: [] }), NOW), null);
  assert.equal(parseSavedGame(raw({ ...base(), sans: ['e4', 5] }), NOW), null);
});

test('a finished game is not offered (fool\'s mate)', () => {
  assert.equal(parseSavedGame(raw({ ...base(), sans: ['f3', 'e5', 'g4', 'Qh4#'] }), NOW), null);
});

test('too old (or from the future) is rejected', () => {
  assert.equal(parseSavedGame(raw({ ...base(), savedAt: NOW - SAVED_GAME_MAX_AGE_MS - 1 }), NOW), null);
  assert.ok(parseSavedGame(raw({ ...base(), savedAt: NOW - SAVED_GAME_MAX_AGE_MS + 1000 }), NOW));
  assert.equal(parseSavedGame(raw({ ...base(), savedAt: NOW + 3 * 24 * 3600 * 1000 }), NOW), null);
});

test('field checks: colour, level, take-backs, two-player flag', () => {
  assert.equal(parseSavedGame(raw({ ...base(), humanColor: 'x' }), NOW), null);
  assert.equal(parseSavedGame(raw({ ...base(), level: 0 }), NOW), null);
  assert.equal(parseSavedGame(raw({ ...base(), level: 8 }), NOW), null);
  assert.equal(parseSavedGame(raw({ ...base(), level: 2.5 }), NOW), null);
  assert.equal(parseSavedGame(raw({ ...base(), undosLeft: -1 }), NOW), null);
  assert.equal(parseSavedGame(raw({ ...base(), twoPlayer: 'no' }), NOW), null);
  assert.equal(parseSavedGame(raw({ ...base(), undosLeft: null }), NOW).undosLeft, null);
});

test('plies are sanitised and padded to the move count; a bad opponent id is dropped', () => {
  const g = parseSavedGame(raw({ ...base(), plies: [{ glyph: 'bogus', betterSan: 5 }], opponent: '<img onerror=1>' }), NOW);
  assert.ok(g);
  assert.equal(g.plies.length, 3);
  assert.deepEqual(g.plies[0], { glyph: null, betterSan: null });
  assert.equal(g.plies[2], null);
  assert.equal(g.opponent, null);
});

test('read/write: write, read back, null removes, blocked storage is harmless', () => {
  const st = memoryStorage();
  const g = parseSavedGame(raw({ ...base(), savedAt: Date.now() }));
  writeSavedGame(st, g);
  assert.ok(st.getItem(SAVED_GAME_KEY));
  assert.deepEqual(readSavedGame(st)?.sans, g.sans);
  writeSavedGame(st, null);
  assert.equal(st.getItem(SAVED_GAME_KEY), null);
  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
  assert.equal(readSavedGame(blocked), null);
  writeSavedGame(blocked, g); // must not throw
  writeSavedGame(null, g);
  assert.equal(readSavedGame(null), null);
});

console.log(`saved-game: ${passed} passed`);
