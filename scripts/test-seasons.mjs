// Unit tests of the season windows (src/seasons.ts) and the season table (public/piece-sets/seasons.json).
//   node scripts/test-seasons.mjs   (npm run test:seasons)
// Shared test vectors with the Eso platformer (sezonni-twisty-hry-navrh-2026-11.md, chapter 1):
// Easter Sunday 2026-04-05, 2027-03-28, 2028-04-16; Ash Wednesday 2027-02-10, 2028-03-01.
import './ts-hooks.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const S = await import('../src/seasons.ts');

let failures = 0;
let count = 0;
function eq(actual, expected, label) {
  count++;
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures++;
    console.error(`FAIL ${label}: got ${a}, want ${e}`);
  }
}
const iso = (day) => S.isoDay(day);
const at = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d, 12); // noon local: no DST edge
};

// --- Easter Sunday (Meeus/Jones/Butcher) ---
const EASTER = {
  1818: '1818-03-22', // earliest possible
  1943: '1943-04-25', // latest possible
  2000: '2000-04-23',
  2019: '2019-04-21',
  2026: '2026-04-05',
  2027: '2027-03-28',
  2028: '2028-04-16',
  2029: '2029-04-01',
  2030: '2030-04-21',
  2038: '2038-04-25',
  2285: '2285-03-22',
};
for (const [y, want] of Object.entries(EASTER)) eq(iso(S.easterSunday(Number(y))), want, `Easter ${y}`);

// --- Ash Wednesday = easter-46 ---
const ASHWED = { 2026: '2026-02-18', 2027: '2027-02-10', 2028: '2028-03-01', 2029: '2029-02-14', 2030: '2030-03-06' };
for (const [y, want] of Object.entries(ASHWED)) eq(iso(S.ashWednesday(Number(y))), want, `Ash Wednesday ${y}`);

// --- rules ---
eq(iso(S.ruleDay('12-01', 2026)), '2026-12-01', 'fixed rule');
eq(iso(S.ruleDay('02-29', 2028)), '2028-02-29', 'fixed 02-29 in a leap year');
eq(iso(S.ruleDay('02-29', 2027)), '2027-03-01', 'fixed 02-29 in a common year lands on 1 March');
eq(iso(S.ruleDay('easter', 2027)), '2027-03-28', 'easter');
eq(iso(S.ruleDay('easter+1', 2027)), '2027-03-29', 'easter+1 (Easter Monday)');
eq(iso(S.ruleDay('easter-28', 2027)), '2027-02-28', 'easter-28');
eq(iso(S.ruleDay('ashwed-1', 2028)), '2028-02-29', 'ashwed-1 2028 (Shrove Tuesday on a leap day)');
eq(iso(S.ruleDay('ashwed-15', 2027)), '2027-01-26', 'ashwed-15 2027');
for (const bad of ['13-01', '12-32', 'easter+', 'easter+1000', 'Easter', 'ashwed - 1', '1-1', '', null, 5]) eq(S.isRule(bad), false, `invalid rule ${JSON.stringify(bad)}`);
for (const good of ['01-06', 'easter', 'easter-46', 'ashwed+0', 'ashwed-15']) eq(S.isRule(good), true, `valid rule ${good}`);

// --- windows from the table ---
const table = S.parseSeasons(JSON.parse(readFileSync(join(root, 'public/piece-sets/seasons.json'), 'utf8')));
eq(table.map((s) => s.id), ['vanoce', 'masopust', 'velikonoce'], 'seasons.json ids');
const vanoce = table.find((s) => s.id === 'vanoce');
const masopust = table.find((s) => s.id === 'masopust');
const velikonoce = table.find((s) => s.id === 'velikonoce');
const win = (s, y) => {
  const w = S.seasonWindow(s, y);
  return `${iso(w.start)}..${iso(w.end)}`;
};
eq(win(vanoce, 2026), '2026-12-01..2027-01-06', 'Christmas window wraps over the new year');
const MASOPUST = {
  2027: '2027-01-26..2027-02-09',
  2028: '2028-02-15..2028-02-29',
  2029: '2029-01-30..2029-02-13',
  2030: '2030-02-19..2030-03-05',
};
for (const [y, want] of Object.entries(MASOPUST)) eq(win(masopust, Number(y)), want, `Masopust window ${y}`);
const VELIKONOCE = {
  2027: '2027-02-28..2027-03-29',
  2028: '2028-03-19..2028-04-17',
  2029: '2029-03-04..2029-04-02',
  2030: '2030-03-24..2030-04-22',
};
for (const [y, want] of Object.entries(VELIKONOCE)) eq(win(velikonoce, Number(y)), want, `Easter window ${y}`);

// --- inSeason, both ends included ---
const inS = [
  [vanoce, '2026-11-30', false],
  [vanoce, '2026-12-01', true],
  [vanoce, '2026-12-24', true],
  [vanoce, '2027-01-01', true],
  [vanoce, '2027-01-06', true],
  [vanoce, '2027-01-07', false],
  [vanoce, '2027-07-01', false],
  [masopust, '2027-01-25', false],
  [masopust, '2027-01-26', true],
  [masopust, '2027-02-09', true],
  [masopust, '2027-02-10', false], // Ash Wednesday: over
  [masopust, '2028-02-14', false],
  [masopust, '2028-02-15', true],
  [masopust, '2028-02-29', true],
  [masopust, '2028-03-01', false],
  [masopust, '2029-01-30', true],
  [masopust, '2029-02-13', true],
  [masopust, '2029-02-14', false],
  [masopust, '2030-02-18', false],
  [masopust, '2030-03-05', true],
  [masopust, '2030-03-06', false],
  [velikonoce, '2027-02-27', false],
  [velikonoce, '2027-02-28', true],
  [velikonoce, '2027-03-28', true], // Easter Sunday
  [velikonoce, '2027-03-29', true], // Easter Monday: the last day
  [velikonoce, '2027-03-30', false],
  [velikonoce, '2028-03-18', false],
  [velikonoce, '2028-04-17', true],
  [velikonoce, '2028-04-18', false],
];
for (const [s, day, want] of inS) eq(S.inSeason(s, at(day)), want, `inSeason ${s.id} ${day}`);
eq(S.inSeason(vanoce, new Date(2026, 11, 1, 0, 0, 0)), true, 'midnight starts the window (local time)');
eq(S.inSeason(vanoce, new Date(2027, 0, 6, 23, 59, 59)), true, 'last second of the window');

// --- active / next season ---
eq(S.activeSeason(table, at('2026-11-26'))?.id ?? null, null, 'no season on 26 Nov');
eq(S.activeSeason(table, at('2026-12-24'))?.id ?? null, 'vanoce', 'Christmas on 24 Dec');
eq(S.activeSeason(table, at('2027-02-05'))?.id ?? null, 'masopust', 'Masopust on 5 Feb 2027');
eq(S.currentOrNextSeason(table, at('2026-11-26'))?.id ?? null, 'vanoce', 'next after 26 Nov is Christmas');
eq(S.currentOrNextSeason(table, at('2027-01-07'))?.id ?? null, 'masopust', 'next after 7 Jan is Masopust');
eq(S.currentOrNextSeason(table, at('2027-02-10'))?.id ?? null, 'velikonoce', 'next after Masopust is Easter');
eq(S.activeSeason(table, at('2027-02-20'))?.id ?? null, null, 'the gap between Masopust and Easter 2027');
eq(S.activeSeason(table, at('2027-03-15'))?.id ?? null, 'velikonoce', 'Easter on 15 Mar 2027');
eq(S.currentOrNextSeason(table, at('2027-03-30'))?.id ?? null, 'vanoce', 'next after Easter is Christmas (table has three seasons)');
eq(S.currentOrNextSeason(table, at('2026-12-31'))?.id ?? null, 'vanoce', '31 Dec is inside Christmas');
eq(S.currentOrNextSeason(table, at('2029-01-07'))?.id ?? null, 'masopust', '7 Jan 2029: Masopust starts 30 Jan of the same year');

// --- the windows never overlap (1900..2099), with each other or across years ---
for (let y = 1900; y <= 2099; y++) {
  const windows = [];
  for (const s of table) for (const yy of [y - 1, y]) {
    const w = S.seasonWindow(s, yy);
    windows.push({ id: s.id, a: S.dayKey(w.start), b: S.dayKey(w.end) });
  }
  for (let i = 0; i < windows.length; i++) for (let j = i + 1; j < windows.length; j++) {
    const p = windows[i];
    const q = windows[j];
    if (p.id !== q.id && p.a <= q.b && q.a <= p.b) eq(`${p.id}/${q.id} overlap`, 'none', `windows ${y}`);
  }
  const m = S.seasonWindow(masopust, y);
  count++;
  if (S.dayKey(m.start) <= y * 10000 + 106) {
    failures++;
    console.error(`FAIL Masopust ${y} starts on or before 6 Jan (${iso(m.start)})`);
  }
}

// --- parseSeasons drops bad entries ---
const warn = console.warn;
const err = console.error;
console.warn = () => {};
console.error = () => {};
eq(S.parseSeasons({ seasons: [{ id: 'x', name: 'X', from: '01-01', to: 'nope' }, { id: 'ok', name: 'Ok', from: 'easter-1', to: 'easter' }, { id: 'ok', name: 'Dup', from: '01-01', to: '01-02' }] }).map((s) => s.id), ['ok'], 'parseSeasons drops invalid and duplicate entries');
eq(S.parseSeasons(null), [], 'parseSeasons(null)');
console.warn = warn;
console.error = err;

// --- override (?datum= / ?sezona=), sessionStorage-backed ---
function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
}
const ss = memoryStorage();
eq(S.readSeasonOverride('', ss), { date: null, season: null }, 'no override');
eq(S.readSeasonOverride('?datum=2027-02-05', ss), { date: { y: 2027, m: 2, d: 5 }, season: null }, '?datum= parsed');
eq(S.readSeasonOverride('', ss), { date: { y: 2027, m: 2, d: 5 }, season: null }, 'override persists in the tab');
eq(S.readSeasonOverride('?sezona=masopust', ss), { date: { y: 2027, m: 2, d: 5 }, season: 'masopust' }, '?sezona= added');
eq(S.readSeasonOverride('?datum=&sezona=', ss), { date: null, season: null }, 'empty values clear');
eq(ss._m.size, 0, 'cleared override leaves nothing stored');
eq(S.readSeasonOverride('?datum=2027-02-30', ss).date, null, 'impossible date rejected');
eq(S.readSeasonOverride('?sezona=<script>', ss).season, null, 'bad season id rejected');
const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => {} };
eq(S.readSeasonOverride('?datum=2027-02-05', broken).date, { y: 2027, m: 2, d: 5 }, 'blocked storage: override for this load only');
eq(S.overrideLabel({ date: { y: 2027, m: 2, d: 5 }, season: null }), 'TESTOVACÍ DATUM 2027-02-05', 'strip label');

// --- pickSeason ---
const none = { date: null, season: null };
eq(S.pickSeason(table, at('2026-11-26'), none, false)?.id ?? null, null, 'public build out of season');
eq(S.pickSeason(table, at('2026-12-02'), none, false)?.id ?? null, 'vanoce', 'public build in Christmas');
eq(S.pickSeason(table, at('2026-11-26'), { date: { y: 2027, m: 2, d: 5 }, season: null }, false)?.id ?? null, 'masopust', '?datum= in Masopust');
eq(S.pickSeason(table, at('2026-12-02'), { date: { y: 2027, m: 4, d: 10 }, season: null }, false)?.id ?? null, null, '?datum= out of season beats the real Christmas');
eq(S.pickSeason(table, at('2026-07-01'), { date: null, season: 'masopust' }, false)?.id ?? null, 'masopust', '?sezona= forces');
eq(S.pickSeason(table, at('2026-12-02'), { date: null, season: 'neexistuje' }, false)?.id ?? null, 'vanoce', 'unknown ?sezona= falls back to the date');
eq(S.pickSeason(table, at('2026-11-26'), none, true)?.id ?? null, 'vanoce', 'dev site previews the next season');
eq(S.pickSeason(table, at('2027-01-10'), none, true)?.id ?? null, 'masopust', 'dev site previews Masopust after Christmas');
eq(S.pickSeason(table, at('2027-04-10'), { date: { y: 2027, m: 4, d: 10 }, season: null }, true)?.id ?? null, null, 'dev site with ?datum= follows the date');

// --- animals.json refers to known seasons only ---
const animals = JSON.parse(readFileSync(join(root, 'public/piece-sets/animals/animals.json'), 'utf8')).animals;
const ids = new Set(table.map((s) => s.id));
for (const a of animals) {
  if (!('season' in a) && !('seasonId' in a)) continue;
  eq(ids.has(a.seasonId), true, `animals.json: ${a.id} seasonId "${a.seasonId}" is in seasons.json`);
  // The previous shell reads only the {from, to} window: Christmas keeps its real one, other seasons a day that never comes.
  const legacy = a.seasonId === 'vanoce' ? { from: '12-01', to: '01-06' } : { from: '02-30', to: '02-30' };
  eq(a.season, legacy, `animals.json: ${a.id} keeps the window the previous shell understands`);
}
eq(animals.filter((a) => a.seasonId === 'masopust').map((a) => a.id), ['koblizci', 'medvedi', 'kominici', 'kobyly', 'sasci'], 'five Masopust characters');
eq(animals.filter((a) => a.seasonId === 'velikonoce').map((a) => a.id), ['kraslice', 'zajicci', 'kuratka', 'beranci', 'pomlazky'], 'five Easter characters');
// Stand-in art never reaches the public build: a seasonal character is either drawn (it has a sheet) or marked.
for (const a of animals.filter((x) => x.seasonId)) {
  eq(a.placeholder === true, !existsSync(join(root, `assets/source/animals/${a.id}.png`)), `animals.json: ${a.id} "placeholder" matches the missing sheet`);
  eq(a.levels.length, 6, `animals.json: ${a.id} has six level names`);
  for (const side of ['light', 'dark']) for (const role of 'KQRBNP') eq(existsSync(join(root, `public/piece-sets/animals/${a.id}/${side}/${role}.png`)), true, `${a.id}/${side}/${role}.png exists`);
}
// Every season has its board palette.
const boardCss = readFileSync(join(root, 'src/styles/board.css'), 'utf8');
for (const s of table) eq(new RegExp(`html\\.skm-board-${s.id} \\.cg-wrap \\{\\s*--board-light: #[0-9a-f]{6};\\s*--board-dark: #[0-9a-f]{6};`).test(boardCss), true, `board.css has a palette for ${s.id}`);

if (failures > 0) {
  console.error(`${failures} of ${count} season checks failed`);
  process.exit(1);
}
console.log(`seasons: ${count} checks passed`);
