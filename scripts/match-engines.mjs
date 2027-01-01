/**
 * Matches between two Stockfish builds (or two settings) at the app's difficulty levels,
 * used to keep the levels as strong as before when the engine version changes.
 *
 * Plays exactly like src/game-controller.ts: same UCI commands (`position fen` without
 * history, `go depth N movetime M`), and on levels with `topMoves` > 1 the same uniform draw
 * among the lines within `topWindowCp` of the best. Both engines run inside one node process
 * per worker; workers run at below-normal priority.
 *
 *   npm i --prefix <dir> --ignore-scripts stockfish@19.0.2      (the other version, outside the repo)
 *   node scripts/match-engines.mjs --new <dir>/node_modules/stockfish --set verify --games 800
 *
 *   --old / --new <package dir>   default for both: node_modules/stockfish of this repo
 *   --mode versions   level N of --new (src/difficulty.ts) against level N of --old (BASELINE_18)
 *   --mode ladder     level N+1 against level N, both on --new with src/difficulty.ts
 *   --mode cross      --new level N and --old level N, each against --old level N+1 (level 6: N-1)
 *   --mode campaign   --levels takes ladder points (1.5,2.5): the campaign opponent of --new
 *                     (campaignDifficulty) against the same point of BASELINE_18 on --old
 *   --mode climb      --levels takes campaign opponents (2-18 by default): opponent N against N-1, as the
 *                     campaign of 18 plays them now (campaignDifficulty), both on --new
 *   --mode pairs      --pairs <file>: JSON list of [a, b], each {"label":"…","settings":{…}}, both on --new
 *   --mode quality    centipawn loss of the moves of --new and --old level N, same positions
 *                     (--games = positions; the judge is the full build of --old, depth 11)
 *   --levels 1,2      default 1-6            --games 400     per level, rounded up to pairs
 *   --set tune|verify which openings         --procs 10      worker processes (at most 18)
 *   --skip 0          leave out the first N openings of the set (for a second, fresh verification)
 *   --try '{"skillLevel":0,"depth":1,"topMoves":8,"topWindowCp":300}'  override the --new level
 *                     (--mode ladder: level N+1; --try-lower overrides level N there)
 *   --feedback        also run the move-feedback analysis before every move (it shares the hash)
 *   --until HH:MM     start no new pair after this local time; the counts then say what is missing
 *   --json <file>     append one JSON line per result
 *
 * Openings: 4 to 10 random legal plies from a fixed seed, material level within one pawn. The
 * tune and verify sets are disjoint by construction (a hash of the position decides). Every
 * opening is played twice with colours swapped; the error is computed over these pairs.
 * The openings and the top-N draws are seeded. The engine's own Skill Level choice is seeded
 * by the clock inside Stockfish, so results on levels 3 to 6 differ slightly between runs.
 */
import './ts-hooks.mjs';
import { fork } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setPriority, constants } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Chess } from 'chess.js';

const { DIFFICULTIES, campaignDifficulty } = await import('../src/difficulty.ts');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const MAX_PLIES = 400;

/** src/difficulty.ts as tuned for Stockfish 18.0.8: the strength to reproduce. Do not edit. */
const BASELINE_18 = {
  1: { skillLevel: 0, depth: 1, movetimeMs: 300, topMoves: 8, topWindowCp: 250 },
  2: { skillLevel: 0, depth: 1, movetimeMs: 300, topMoves: 5, topWindowCp: 120 },
  3: { skillLevel: 0, depth: 2, movetimeMs: 400, topMoves: 1, topWindowCp: 0 },
  4: { skillLevel: 1, depth: 3, movetimeMs: 500, topMoves: 1, topWindowCp: 0 },
  5: { skillLevel: 3, depth: 4, movetimeMs: 700, topMoves: 1, topWindowCp: 0 },
  6: { skillLevel: 6, depth: 6, movetimeMs: 1000, topMoves: 1, topWindowCp: 0 },
};
const flatten = (d) => ({ skillLevel: d.options.skillLevel, multiPv: d.options.multiPv, ...d.limits, topMoves: d.topMoves, topWindowCp: d.topWindowCp });
/** Opponent 1 to 18 of the campaign, as src/campaign.ts places them. */
const OPPONENTS = 18;
const opponentAt = (n) => flatten(campaignDifficulty(1 + (5 * (n - 1)) / (OPPONENTS - 1)));
const CURRENT = Object.fromEntries(DIFFICULTIES.map((d) => [d.level, flatten(d)]));

/** The campaign of 18: BASELINE_18 linearly interpolated, as src/difficulty.ts did it then. */
function baselineAt(x) {
  const lo = BASELINE_18[Math.floor(x)];
  const hi = BASELINE_18[Math.ceil(x)];
  return Object.fromEntries(Object.keys(lo).map((k) => [k, Math.round(lo[k] + (hi[k] - lo[k]) * (x - Math.floor(x)))]));
}

// ---------------------------------------------------------------------------- openings

function hash32(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return (h ^ (h >>> 13)) >>> 0;
}

/** mulberry32 */
function random(seedText) {
  let a = hash32(seedText);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
function materialBalance(chess) {
  let sum = 0;
  for (const row of chess.board()) for (const sq of row) if (sq) sum += sq.color === 'w' ? VALUE[sq.type] : -VALUE[sq.type];
  return sum;
}

function openingFen(set, index) {
  const rnd = random(`opening/${set}/${index}`);
  for (;;) {
    const chess = new Chess();
    const plies = 4 + Math.floor(rnd() * 7);
    for (let i = 0; i < plies && !chess.isGameOver(); i++) {
      const moves = chess.moves();
      chess.move(moves[Math.floor(rnd() * moves.length)]);
    }
    if (chess.isGameOver() || Math.abs(materialBalance(chess)) > 1) continue;
    const fen = chess.fen();
    const key = fen.split(' ').slice(0, 4).join(' ');
    if ((hash32(key) & 1) === (set === 'verify' ? 1 : 0)) return fen;
  }
}

// ---------------------------------------------------------------------------- engine

async function loadEngine(packageDir, build = 'lite-single') {
  const { buildVersion } = require(join(packageDir, 'package.json'));
  const init = require(join(packageDir, 'index.js'));
  let onLine = () => {};
  const listener = (line) => onLine(line);
  const path = join(packageDir, 'bin', `stockfish-${buildVersion}-${build}.js`);
  delete require.cache[path]; // 18's loader works once per module instance; both sides may use it
  // Before 19 the package returned a promise, since 19 the engine object itself.
  const engine = await init(path);
  engine.listener = listener;
  const send = engine.processCommand ? (c) => engine.processCommand(c) : (c) => engine.ccall('command', null, ['string'], [c], { async: /^go\b/.test(c) });
  while (engine.processCommand === undefined && engine.ccall === undefined) await new Promise((r) => setTimeout(r, 10));
  const ask = (command, last, each) =>
    new Promise((done) => {
      onLine = (line) => {
        each?.(line);
        if (line.startsWith(last)) done(line);
      };
      send(command);
    });
  let name = '';
  await ask('uci', 'uciok', (l) => l.startsWith('id name') && (name = l.slice(8)));
  send('setoption name UCI_LimitStrength value false');
  return { name, send, ask, options: '' };
}

function setOptions(engine, skillLevel, multiPv) {
  const key = `${skillLevel}/${multiPv}`;
  if (engine.options === key) return;
  engine.options = key;
  engine.send(`setoption name Skill Level value ${skillLevel}`);
  engine.send(`setoption name MultiPV value ${multiPv}`);
}

/** Searches so far and those that took 90 % of their `movetime` or more: there the clock (the load of the PC) decides, not the depth. */
const searches = { all: 0, timed: 0 };

async function chooseMove(engine, s, fen, rnd, feedback) {
  if (feedback) {
    // The app judges the child's move with the same worker (src/game-controller.ts, runAnalysis).
    setOptions(engine, 20, 1);
    engine.send(`position fen ${fen}`);
    await engine.ask(`go depth ${feedback.depth} movetime ${feedback.movetimeMs}`, 'bestmove');
  }
  setOptions(engine, s.skillLevel, s.multiPv ?? (s.topMoves > 1 ? s.topMoves : 1));
  engine.send(`position fen ${fen}`);
  const lines = new Map();
  const startedAt = performance.now();
  const best = await engine.ask(`go depth ${s.depth} movetime ${s.movetimeMs}`, 'bestmove', (line) => {
    if (s.topMoves <= 1 || !line.startsWith('info ')) return;
    const m = / multipv (\d+) .*?score (cp|mate) (-?\d+).*? pv (\S+)/.exec(line);
    if (!m || Number(m[1]) > s.topMoves) return;
    const v = Number(m[3]);
    lines.set(Number(m[1]), { score: m[2] === 'cp' ? v : v > 0 ? 10000 - v : -10000 - v, move: m[4] });
  });
  searches.all++;
  if (performance.now() - startedAt >= 0.9 * s.movetimeMs) searches.timed++;
  if (s.topMoves <= 1 || lines.size === 0) return best.split(/\s+/)[1];
  const sorted = [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l);
  const candidates = sorted.filter((l) => sorted[0].score - l.score <= s.topWindowCp);
  return (candidates[Math.floor(rnd() * candidates.length)] ?? sorted[0]).move;
}

/** 1 = `a` won, 0.5 = draw, 0 = `b` won. */
async function playGame(a, b, fen, aIsWhite, rnd, feedback) {
  for (const engine of new Set([a.engine, b.engine])) {
    engine.send('ucinewgame');
    await engine.ask('isready', 'readyok');
  }
  const chess = new Chess(fen);
  for (let ply = 0; ply < MAX_PLIES && !chess.isGameOver(); ply++) {
    const side = (chess.turn() === 'w') === aIsWhite ? a : b;
    chess.move(await chooseMove(side.engine, side.settings, chess.fen(), rnd, feedback));
  }
  if (!chess.isCheckmate()) return 0.5;
  return (chess.turn() === 'b') === aIsWhite ? 1 : 0;
}

/** Score of the side to move at full strength, clamped so that won positions do not dominate. */
async function judge(engine, fen) {
  let score = 0;
  engine.send(`position fen ${fen}`);
  await engine.ask('go depth 11', 'bestmove', (line) => {
    const m = / score (cp|mate) (-?\d+)/.exec(line);
    if (m) score = m[1] === 'cp' ? Number(m[2]) : Math.sign(Number(m[2])) * 10000;
  });
  return Math.max(-1000, Math.min(1000, score));
}

/** Centipawn loss of the moves `a` and `b` choose in one position from the middle of a level 3 game. */
async function moveLosses(a, b, referee, fen, rnd) {
  const chess = new Chess(fen);
  const plies = Math.floor(rnd() * 50);
  for (let i = 0; i < plies && !chess.isGameOver(); i++) chess.move(await chooseMove(b.engine, BASELINE_18[3], chess.fen(), rnd));
  if (chess.isGameOver() || chess.moves().length < 2) return null;
  const at = chess.fen();
  const best = await judge(referee, at);
  if (Math.abs(best) > 700) return null; // decided: a loss says little
  const losses = [];
  for (const side of [a, b]) {
    const move = await chooseMove(side.engine, side.settings, at, rnd);
    const after = new Chess(at);
    after.move(move);
    const value = after.isCheckmate() ? 1000 : after.isGameOver() ? 0 : -(await judge(referee, after.fen()));
    losses.push(Math.max(0, best - value));
  }
  return losses;
}

// ---------------------------------------------------------------------------- worker

async function worker() {
  const engines = new Map();
  // Two instances even for the same package: opponents must not share a hash table.
  const engineFor = async (dir, slot) => {
    const key = `${slot}|${dir}`;
    if (!engines.has(key)) engines.set(key, await loadEngine(dir));
    return engines.get(key);
  };
  process.on('message', async (job) => {
    try {
      const a = { engine: await engineFor(job.a.dir, 'a'), settings: job.a.settings };
      const b = { engine: await engineFor(job.b.dir, 'b'), settings: job.b.settings };
      const fen = openingFen(job.set, job.index);
      if (job.judgeDir) {
        if (!engines.has('judge')) engines.set('judge', await loadEngine(job.judgeDir, 'single'));
        const losses = await moveLosses(a, b, engines.get('judge'), fen, random(`quality/${job.set}/${job.index}`));
        process.send({ scores: losses, names: [a.engine.name, b.engine.name] });
        return;
      }
      const scores = [];
      for (const aIsWhite of [true, false]) {
        scores.push(await playGame(a, b, fen, aIsWhite, random(`moves/${job.set}/${job.index}/${aIsWhite}`), job.feedback));
      }
      process.send({ scores, names: [a.engine.name, b.engine.name], searches: { ...searches } });
      searches.all = searches.timed = 0;
    } catch (err) {
      console.error(err);
      process.exit(1);
    }
  });
}

// ---------------------------------------------------------------------------- main

async function main() {
  const { values: opt } = parseArgs({
    options: {
      old: { type: 'string' }, new: { type: 'string' }, mode: { type: 'string', default: 'versions' },
      levels: { type: 'string' }, pairs: { type: 'string' }, games: { type: 'string', default: '400' },
      set: { type: 'string', default: 'tune' }, procs: { type: 'string', default: '10' },
      skip: { type: 'string', default: '0' },
      try: { type: 'string' }, 'try-lower': { type: 'string' }, feedback: { type: 'boolean', default: false }, until: { type: 'string' }, json: { type: 'string' },
    },
  });
  if (!['tune', 'verify'].includes(opt.set)) throw new Error('--set must be tune or verify');
  const own = join(ROOT, 'node_modules', 'stockfish');
  const oldDir = resolve(opt.old ?? own);
  const newDir = resolve(opt.new ?? own);
  const quality = opt.mode === 'quality';
  const pairs = quality ? Number(opt.games) : Math.ceil(Number(opt.games) / 2);
  const override = (level, json) => (json ? { ...CURRENT[level], multiPv: undefined, ...JSON.parse(json) } : CURRENT[level]);
  const newSettings = (level) => override(level, opt.try);
  const feedback = opt.feedback ? (await import('../src/feedback.ts')).ANALYSIS : null;
  if (opt.feedback && !feedback) throw new Error('src/feedback.ts exports no ANALYSIS limits');

  const matches = [];
  if (opt.mode === 'pairs') {
    for (const pair of JSON.parse(readFileSync(opt.pairs, 'utf8'))) matches.push(pair.map((side) => ({ ...side, dir: newDir })));
  }
  const climbers = Array.from({ length: OPPONENTS - 1 }, (_, i) => i + 2);
  const levels = opt.levels ? opt.levels.split(',').map(Number) : opt.mode === 'climb' ? climbers : [1, 2, 3, 4, 5, 6];
  for (const level of opt.mode === 'pairs' ? [] : levels) {
    if (opt.mode === 'climb') {
      if (!climbers.includes(level)) throw new Error(`--mode climb: no opponent ${level} with one before it`);
      matches.push([level, level - 1].map((n) => ({ label: `opponent ${n}`, dir: newDir, settings: opponentAt(n) })));
      continue;
    }
    const now = { label: `new L${level}`, dir: newDir, settings: newSettings(level) };
    const before = { label: `old L${level}`, dir: oldDir, settings: BASELINE_18[level] };
    if (opt.mode === 'versions' || opt.mode === 'quality') matches.push([now, before]);
    else if (opt.mode === 'campaign') {
      matches.push([{ ...now, label: `new x${level}`, settings: flatten(campaignDifficulty(level)) }, { ...before, label: `old x${level}`, settings: baselineAt(level) }]);
    } else if (opt.mode === 'ladder') {
      if (CURRENT[level + 1]) matches.push([{ label: `new L${level + 1}`, dir: newDir, settings: newSettings(level + 1) }, { ...now, settings: override(level, opt['try-lower']) }]);
    } else if (opt.mode === 'cross') {
      const other = level < 6 ? level + 1 : level - 1;
      const rival = { label: `old L${other}`, dir: oldDir, settings: BASELINE_18[other] };
      matches.push([now, rival], [before, rival]);
    } else throw new Error(`unknown --mode ${opt.mode}`);
  }

  let stopAt = Infinity;
  if (opt.until) {
    const [h, m] = opt.until.split(':').map(Number);
    const t = new Date();
    t.setHours(h, m, 0, 0);
    stopAt = t.getTime();
  }

  const count = Math.min(18, Math.max(1, Number(opt.procs)), pairs);
  const workers = Array.from({ length: count }, () => {
    const child = fork(fileURLToPath(import.meta.url), ['--worker'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
    return child;
  });
  try {
    for (const [a, b] of matches) {
      const startedAt = Date.now();
      let next = 0;
      let names = [];
      const searched = { all: 0, timed: 0 };
      const results = [];
      await Promise.all(
        workers.map(
          (child) =>
            new Promise((done, fail) => {
              const give = () => {
                if (next >= pairs || Date.now() >= stopAt) {
                  child.off('message', onMessage);
                  child.off('exit', onExit);
                  done();
                } else child.send({ a, b, set: opt.set, index: Number(opt.skip) + next++, feedback, judgeDir: quality ? oldDir : null });
              };
              const onMessage = (r) => {
                if (r.scores) results.push(r.scores);
                names = r.names;
                searched.all += r.searches?.all ?? 0;
                searched.timed += r.searches?.timed ?? 0;
                give();
              };
              const onExit = (code) => fail(new Error(`worker ended with ${code}`));
              child.on('message', onMessage);
              child.on('exit', onExit);
              give();
            }),
        ),
      );
      const n = results.length;
      if (quality) {
        const side = (i) => {
          const x = results.map((l) => l[i]);
          const mean = x.reduce((s, v) => s + v, 0) / n;
          const share = (limit) => +((100 * x.filter((v) => v >= limit).length) / n).toFixed(1);
          return { loss: Math.round(mean), se: +Math.sqrt(x.reduce((s, v) => s + (v - mean) ** 2, 0) / n / n).toFixed(1), over200: share(200), over500: share(500) };
        };
        const row = { mode: opt.mode, set: opt.set, a: a.label, b: b.label, engines: names, settings: a.settings, positions: n, new: side(0), old: side(1) };
        console.log(JSON.stringify(row));
        if (opt.json) appendFileSync(opt.json, `${JSON.stringify(row)}\n`);
        continue;
      }
      const means = results.map(([x, y]) => (x + y) / 2);
      const mean = means.reduce((s, x) => s + x, 0) / n;
      const se = Math.sqrt(means.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, n - 1) / n);
      const flat = results.flat();
      const row = {
        mode: opt.mode, set: opt.set, skip: Number(opt.skip), feedback: opt.feedback, a: a.label, b: b.label, engines: names, settings: a.settings, rival: b.settings,
        games: flat.length, missing: pairs * 2 - flat.length,
        w: flat.filter((x) => x === 1).length, d: flat.filter((x) => x === 0.5).length, l: flat.filter((x) => x === 0).length,
        searches: searched.all, timed: searched.timed, score: +(mean * 100).toFixed(1), ci95: +(196 * se).toFixed(1), seconds: Math.round((Date.now() - startedAt) / 1000),
      };
      console.log(`${opt.set} ${names[0]} ${a.label} vs ${names[1]} ${b.label}: ${row.score} % ±${row.ci95} (${row.games} games, +${row.w} =${row.d} -${row.l}${row.missing ? `, ${row.missing} missing` : ''}, ${row.seconds} s, ${row.timed} of ${row.searches} searches cut by time) ${JSON.stringify(a.settings)}`);
      if (opt.json) appendFileSync(opt.json, `${JSON.stringify(row)}\n`);
    }
  } finally {
    for (const child of workers) {
      child.removeAllListeners('exit');
      child.kill();
    }
  }
}

await (process.argv.includes('--worker') ? worker() : main());
