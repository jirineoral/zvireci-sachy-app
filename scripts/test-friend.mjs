/**
 * "Hrát s kamarádem" end to end: two browsers (390 px) against a local `wrangler dev` relay. Each
 * side sees the character the other one picked; and both mixes of the old and the new version still
 * play a game to the end.
 *
 *   node scripts/test-friend.mjs          (npm run test:friend)
 *
 *   FRIEND_OLD_REF=<commit>   the "old version" (client and relay); default: the last one without characters
 *   SHOTS=<folder>            where the screenshots go (default: <temp>/sachy-friend-shots)
 *
 * The client is built with the local relay's address (`--mode development`, the only mode that takes
 * a ws:// relay) and served to the browsers by request interception at http://127.0.0.1:5173, an
 * origin the relay accepts; no port is taken for it. Needs `npm ci` here and in worker/.
 */
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, newPage } from './ui-harness.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORK = join(ROOT, 'dist-friend');
const OLD_SRC = join(WORK, 'old-src');
const OLD_REF = process.env.FRIEND_OLD_REF ?? 'c8597e2';
const SHOTS = process.env.SHOTS ?? join(tmpdir(), 'sachy-friend-shots');
const ORIGIN = 'http://127.0.0.1:5173';

function assert(cond, message) {
  if (!cond) throw new Error(message);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- builds and relays -----------------------------------------------------------------

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

function build(cwd, out, port) {
  execFileSync(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'development', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], {
    cwd,
    env: { ...process.env, VITE_FRIEND_WS: `ws://127.0.0.1:${port}` },
    stdio: 'inherit',
  });
}

/** The old version's sources, inside the repo so that node_modules is found by walking up. */
function checkoutOld() {
  rmSync(OLD_SRC, { recursive: true, force: true });
  mkdirSync(OLD_SRC, { recursive: true });
  execFileSync('git', ['archive', '--format=tar', '-o', join(OLD_SRC, 'old.tar'), OLD_REF, 'index.html', 'public', 'src', 'vite.config.ts', 'tsconfig.json', 'package.json', 'worker/src', 'worker/wrangler.toml', 'docs/PROMPTS.md'], { cwd: ROOT });
  execFileSync('tar', ['-xf', 'old.tar'], { cwd: OLD_SRC });
  cpSync(join(ROOT, 'public/engine'), join(OLD_SRC, 'public/engine'), { recursive: true });
}

/** `wrangler dev` of `dir` (a worker folder) on `port`; `stop` ends only the process tree started here. */
async function startRelay(dir, port) {
  const state = mkdtempSync(join(tmpdir(), 'sachy-relay-'));
  const child = spawn(
    process.execPath,
    [join(ROOT, 'worker/node_modules/wrangler/bin/wrangler.js'), 'dev', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(await freePort()), '--persist-to', state],
    { cwd: dir, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  const stop = async () => {
    const gone = child.exitCode !== null ? Promise.resolve() : new Promise((r) => child.once('exit', r));
    if (child.exitCode === null) {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else child.kill();
    }
    await gone;
    await sleep(500); // workerd lets go of the port and the state folder
    try {
      rmSync(state, { recursive: true, force: true });
    } catch {
      // still held: it is in the temp folder
    }
  };
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) break;
    try {
      if ((await fetch(`http://127.0.0.1:${port}/`)).status === 204) return { stop, log: () => log };
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  await stop();
  throw new Error(`wrangler dev did not start:\n${log}`);
}

// --- a player --------------------------------------------------------------------------

const opened = [];

/** A fresh browser with its own storage; `build` = 'new' or 'old'; `viewport` = a phone of another size. */
async function player(browser, { build: which = 'new', animal, opponent, color = 'w', date, local = {}, relay, viewport } = {}) {
  const seed = { 'skm.intro': 'off', 'skm.pieceDrop': 'off', 'skm.sounds': 'off', 'skm.color': color, 'skm.pieceFamily': 'hlavy', ...local };
  if (animal) seed['skm.animal'] = animal;
  if (opponent) seed['skm.opponent'] = opponent;
  const p = await newPage(browser, 'phone390', { local: seed, ...(date ? { date } : {}) });
  if (viewport) await p.page.setViewportSize(viewport);
  // A phone has a share sheet; not every test browser does.
  await p.context.addInitScript(() => (navigator.share ??= async () => {}));
  const dist = join(WORK, which);
  // An intercepted page has no network address of its own, so the browser asks before it may reach the local relay.
  await p.context.grantPermissions(['local-network-access'], { origin: ORIGIN });
  await p.context.route(`${ORIGIN}/**`, async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    const file = join(dist, path === '/' ? 'index.html' : path);
    if (file.startsWith(dist) && existsSync(file)) return route.fulfill({ path: file });
    return route.fulfill({ status: 404, body: '' });
  });
  await p.context.route('https://**', (route) => route.abort());
  p.sent = []; // WebSocket frames this player sent
  p.page.on('websocket', (ws) => ws.on('framesent', (f) => p.sent.push(String(f.payload))));
  if (relay) await relay(p.page);
  opened.push(p);
  return p;
}

const ready = (page) => page.waitForFunction(() => document.querySelectorAll('select.side option').length > 0 && document.querySelector('select.animal option') !== null);

async function open(p, hash = '') {
  await p.page.goto(`${ORIGIN}/${hash}`);
  await ready(p.page);
}

/** Host makes a link, guest opens it; waits until both sit at the table. */
async function pair(host, guest) {
  await open(host);
  await host.page.click('button.friend');
  await host.page.click('.friend-create');
  await host.page.waitForFunction(() => /Čekám/.test(document.querySelector('.friend-text').textContent));
  const room = await host.page.evaluate(() => JSON.parse(localStorage.getItem('skm.friend')).room);
  await open(guest, `#hra=${room}`);
  for (const p of [host, guest]) await p.page.waitForFunction(() => document.querySelector('.friend-text').textContent.trim().match(/^Hraješ s kamarádem — máš (bílé|černé)\.$/));
  for (const p of [host, guest]) await settled(p.page);
  return room;
}

/** Waits for a scroll to the board (the host, as the friend arrives) to end: a tap during it misses. */
async function settled(page) {
  let last = null;
  for (let i = 0; i < 40; i++) {
    const y = await page.evaluate(() => window.scrollY);
    if (y === last) return;
    last = y;
    await sleep(250);
  }
  throw new Error('the page keeps scrolling');
}

/** What the board shows: both characters, the line above it, and the image of each side's pieces. */
const view = (page) =>
  page.evaluate(() => {
    const cls = document.documentElement.className;
    const img = (c) => /animals\/([a-z0-9-]+)\//.exec(getComputedStyle(document.querySelector(`.board piece.${c}`)).backgroundImage)?.[1] ?? null;
    return {
      white: /skm-white-([a-z0-9-]+)/.exec(cls)?.[1] ?? null,
      black: /skm-black-([a-z0-9-]+)/.exec(cls)?.[1] ?? null,
      whitePieces: img('white'),
      blackPieces: img('black'),
      matchup: document.querySelector('.matchup').textContent,
    };
  });

/** Waits for the two characters on this board, pieces included. */
async function shows(p, white, black, label) {
  try {
    await p.page.waitForFunction(
      ([w, b]) => {
        const img = (c) => getComputedStyle(document.querySelector(`.board piece.${c}`)).backgroundImage;
        return document.documentElement.classList.contains(`skm-white-${w}`) && document.documentElement.classList.contains(`skm-black-${b}`) && img('white').includes(`animals/${w}/`) && img('black').includes(`animals/${b}/`);
      },
      [white, black],
      { timeout: 10000 },
    );
  } catch {
    throw new Error(`${label}: want ${white}/${black}, board shows ${JSON.stringify(await view(p.page))}`);
  }
}

async function matchupHas(p, text, label) {
  try {
    await p.page.waitForFunction((t) => document.querySelector('.matchup').textContent.includes(t), text, { timeout: 5000 });
  } catch {
    throw new Error(`${label}: "${text}" not in "${(await view(p.page)).matchup}"`);
  }
}

async function choose(p, selector, value) {
  await p.page.evaluate(() => (document.querySelector('details.settings').open = true));
  await p.page.selectOption(selector, value);
}

async function clickSquare({ page }, square) {
  await page.locator('.board').scrollIntoViewIfNeeded();
  // chessground learns about a scroll from its event, a frame later: a tap in the same frame (no finger is
  // that fast) would be measured against the old place of the board.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const black = await page.evaluate(() => document.querySelector('.board .cg-wrap, .board.cg-wrap')?.classList.contains('orientation-black') ?? false);
  const box = await page.locator('.board').boundingBox();
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const size = box.width / 8;
  await page.mouse.click(box.x + ((black ? 7 - file : file) + 0.5) * size, box.y + ((black ? rank : 7 - rank) + 0.5) * size);
}

const plies = (page) => page.locator('.move-list li > span.san').count();

/** Plays `moves` ("e2e4") in turn, `white` first; each must arrive on both boards. */
async function play(white, black, moves) {
  for (const uci of moves) {
    const n = await plies(white.page);
    const mover = n % 2 === 0 ? white : black;
    await clickSquare(mover, uci.slice(0, 2));
    await clickSquare(mover, uci.slice(2, 4));
    for (const p of [white, black]) await p.page.waitForFunction((want) => document.querySelectorAll('.move-list li > span.san').length === want, n + 1, { timeout: 10000 });
  }
}
const FOOLS_MATE = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];

async function rematch(a, b) {
  await a.page.click('.friend-rematch');
  await b.page.click('.friend-rematch');
  for (const p of [a, b]) await p.page.waitForFunction(() => document.querySelectorAll('.move-list li > span.san').length === 0);
}

async function shot(p, name) {
  await p.page.evaluate(() => window.scrollTo(0, 0));
  await p.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const noErrors = (...players) => {
  for (const p of players) assert(p.errors.length === 0, `page errors: ${p.errors.join(' | ')}`);
};

// --- new relay, new clients ------------------------------------------------------------

const tests = [];
const test = (relay, name, fn) => tests.push({ relay, name, fn });

test('new', 'each sees the other’s pick; a change, a dropped connection, a rematch and another style', async (browser) => {
  const host = await player(browser, { animal: 'kocky', opponent: 'had', color: 'w' });
  const guest = await player(browser, { animal: 'mysky', opponent: 'slepice' });
  await pair(host, guest);
  await shows(host, 'kocky', 'mysky', 'host after pairing');
  await shows(guest, 'kocky', 'mysky', 'guest after pairing');
  await matchupHas(host, 'Kamarád: myšky (černé)', 'host');
  await matchupHas(guest, 'Kamarád: kočky (bílé)', 'guest');
  await play(host, guest, ['e2e4', 'e7e5']);
  await shot(host, '01-host-pair');
  await shot(guest, '02-guest-pair');

  await choose(guest, 'select.animal', 'vosy');
  await shows(host, 'kocky', 'vosy', 'host after the guest changed');
  await choose(host, 'select.animal', 'lamy');
  await shows(guest, 'lamy', 'vosy', 'guest after the host changed');
  await matchupHas(host, 'Kamarád: vosy', 'host after change');
  await shot(host, '03-host-after-change');
  // The own "opponent" choice does not override the friend, and is kept.
  await choose(host, 'select.opponent', 'tucnaci');
  await sleep(300);
  await shows(host, 'lamy', 'vosy', 'host after choosing a computer opponent');
  await choose(host, 'select.opponent', 'had');

  // The guest drops; the host switches meanwhile and keeps seeing the guest's last pick.
  await guest.page.goto('about:blank');
  await host.page.waitForFunction(() => /odpojený/.test(document.querySelector('.friend-text').textContent));
  await shows(host, 'lamy', 'vosy', 'host while the guest is away');
  await choose(host, 'select.animal', 'zabky');
  await open(guest);
  await shows(guest, 'zabky', 'vosy', 'guest back');
  await shows(host, 'zabky', 'vosy', 'host after the guest is back');
  // The host reloads.
  await host.page.reload();
  await ready(host.page);
  await shows(host, 'zabky', 'vosy', 'host after a reload');
  await shows(guest, 'zabky', 'vosy', 'guest after the host reloaded');

  await host.page.waitForFunction(() => document.querySelectorAll('.move-list li > span.san').length === 2);
  await play(host, guest, ['f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7']); // mate
  await rematch(host, guest);
  await shows(host, 'vosy', 'zabky', 'host in the rematch');
  await shows(guest, 'vosy', 'zabky', 'guest in the rematch');
  await matchupHas(host, 'Kamarád: vosy (bílé)', 'host in the rematch');
  await play(guest, host, ['d2d4', 'd7d5']);
  await shot(host, '04-host-rematch');
  await shot(guest, '05-guest-rematch');

  // A style without characters: the friend falls back to the own computer opponent, then returns.
  await choose(guest, 'select.piece-family', 'klasicke');
  await shows(host, 'had', 'zabky', 'host while the guest plays the classic set');
  assert(!(await view(host.page)).matchup.includes('Kamarád:'), 'a friend name without a character');
  await choose(guest, 'select.piece-family', 'hlavy');
  await shows(host, 'vosy', 'zabky', 'host after the guest is back to characters');

  // Same character on both sides is allowed: it is the friend's own pick.
  await choose(guest, 'select.animal', 'zabky');
  await shows(host, 'zabky', 'zabky', 'host, the same character');

  // Leaving gives the computer opponent back.
  await host.page.click('.friend-leave');
  await host.page.click('.friend-leave');
  await shows(host, 'zabky', 'had', 'host after leaving (colour w again)');
  assert((await host.page.evaluate(() => localStorage.getItem('skm.opponent'))) === 'had', 'stored opponent changed');
  noErrors(host, guest);
});

test('new', 'an id that is not a character of the game changes nothing (hostile friend)', async (browser, { port }) => {
  const host = await player(browser, { animal: 'kocky', opponent: 'had', color: 'w' });
  await open(host);
  await host.page.click('button.friend');
  await host.page.click('.friend-create');
  await host.page.waitForFunction(() => /Čekám/.test(document.querySelector('.friend-text').textContent));
  const room = await host.page.evaluate(() => JSON.parse(localStorage.getItem('skm.friend')).room);
  const raw = new WebSocket(`ws://127.0.0.1:${port}/r/${room}`, { headers: { Origin: ORIGIN } });
  await new Promise((resolve, reject) => {
    raw.onopen = resolve;
    raw.onerror = () => reject(new Error('raw peer could not connect'));
  });
  const say = async (msg) => {
    raw.send(JSON.stringify(msg));
    await sleep(400);
  };
  await say({ t: 'hello', token: 'a'.repeat(20), animal: 'mysky' });
  await shows(host, 'kocky', 'mysky', 'raw peer joined');
  for (const animal of ['drak-neznamy', '<img src=x onerror=alert(1)>', '__proto__', 'x'.repeat(40), 7, { id: 'vosy' }]) {
    await say({ t: 'animal', animal });
    await shows(host, 'kocky', 'mysky', `after ${JSON.stringify(animal)}`);
    await matchupHas(host, 'Kamarád: myšky', `after ${JSON.stringify(animal)}`);
  }
  await say({ t: 'animal', animal: 'vosy' }); // the channel is still alive
  await shows(host, 'kocky', 'vosy', 'a known id after the unknown ones');
  assert(await host.page.evaluate(() => document.querySelector('img[src="x"]') === null && !document.documentElement.className.includes('drak')), 'a foreign id reached the page');
  raw.close();
  noErrors(host);
});

test('new', 'the client checks the id itself (a relay that passes anything on)', async (browser) => {
  let inject = null;
  const host = await player(browser, {
    animal: 'kocky',
    opponent: 'had',
    color: 'w',
    relay: (page) =>
      page.routeWebSocket(/\/r\//, (ws) => {
        ws.connectToServer(); // frames pass both ways
        inject = (msg) => ws.send(JSON.stringify(msg));
      }),
  });
  const guest = await player(browser, { animal: 'mysky' });
  await pair(host, guest);
  await shows(host, 'kocky', 'mysky', 'paired');
  for (const msg of [
    { t: 'animal', animal: '<img src=x onerror=alert(1)>' },
    { t: 'animal', animal: 'drak-neznamy' },
    { t: 'animal', animal: 'constructor' },
    { t: 'peer', online: true, animal: 'drak-neznamy' },
    { t: 'peer', online: true, animal: '"><img src=x>' },
  ]) {
    inject(msg);
    await sleep(300);
    await shows(host, 'kocky', 'mysky', `after ${JSON.stringify(msg)}`);
    await matchupHas(host, 'Kamarád: myšky', `after ${JSON.stringify(msg)}`);
  }
  assert(await host.page.evaluate(() => document.querySelector('img[src="x"]') === null && !/drak|constructor/.test(document.documentElement.className)), 'a foreign id reached the page');
  noErrors(host, guest);
});

test('new', 'seasonal characters: shown to a friend with the theme off, and a random one is the same on both boards', async (browser) => {
  const date = '2026-12-15';
  const host = await player(browser, { date, color: 'w', local: { 'skm.animal.season.vanoce': 'certi' } });
  const guest = await player(browser, { date, animal: 'mysky', local: { 'skm.season.vanoce': 'off' } });
  await pair(host, guest);
  await shows(host, 'certi', 'mysky', 'seasonal host');
  await shows(guest, 'certi', 'mysky', 'guest with the theme off');
  await shot(host, '06-host-season');
  await shot(guest, '07-guest-season-off');

  // Default seasonal preference: a random character, a new one each game.
  const random = await player(browser, { date, color: 'w' });
  const other = await player(browser, { date, animal: 'mysky', local: { 'skm.season.vanoce': 'off' } });
  await pair(random, other);
  const same = async (label, side) => {
    await sleep(800);
    const mine = (await view(random.page))[side];
    const theirs = (await view(other.page))[side];
    assert(mine === theirs, `${label}: own ${mine}, friend sees ${theirs}`);
  };
  await same('random seasonal player', 'white');
  await play(random, other, FOOLS_MATE);
  await rematch(random, other);
  await same('random seasonal player in the rematch', 'black');

  // A friend who does not have that character (no season there): ignored, the own opponent stays.
  const plain = await player(browser, { opponent: 'slepice', animal: 'mysky' });
  const xmas = await player(browser, { date, local: { 'skm.animal.season.vanoce': 'certi' } });
  await pair(plain, xmas);
  await sleep(800);
  const v = await view(plain.page);
  const theirSide = v.white === 'mysky' ? 'black' : 'white';
  assert(v[theirSide] === 'slepice' && !v.matchup.includes('Kamarád:'), `a character this game does not have: ${JSON.stringify(v)}`);
  noErrors(host, guest, random, other, plain, xmas);
});

// --- layout and reconnects ----------------------------------------------------------------

const inViewport = (page, selector) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    const r = el.getBoundingClientRect();
    return !el.hidden && r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight;
  }, selector);

for (const viewport of [{ width: 390, height: 664 }, { width: 375, height: 553 }]) {
  const size = `${viewport.width}x${viewport.height}`;
  test('new', `${size}: the link buttons stay on screen until the friend arrives`, async (browser) => {
    const host = await player(browser, { animal: 'kocky', color: 'w', viewport });
    await open(host);
    await host.page.click('button.friend');
    await host.page.click('.friend-create');
    await host.page.waitForFunction(() => /Čekám, až ho otevře|Zkopíruj odkaz/.test(document.querySelector('.friend-text').textContent));
    await sleep(1000); // a smooth scroll would be over
    for (const b of ['.friend-share', '.friend-copy']) assert(await inViewport(host.page, b), `${b} is off the screen after creating the link`);
    if (viewport.width === 390) await host.page.screenshot({ path: join(SHOTS, `10-created-${size}.png`) });
    const room = await host.page.evaluate(() => JSON.parse(localStorage.getItem('skm.friend')).room);
    const guest = await player(browser, { animal: 'mysky', viewport });
    await open(guest, `#hra=${room}`);
    for (const p of [host, guest]) {
      await p.page.waitForFunction(() => !document.querySelector('details.settings').open);
      await p.page.waitForFunction(() => {
        const r = document.querySelector('.board').getBoundingClientRect();
        return r.top >= -1 && r.bottom <= window.innerHeight + 1;
      });
    }
    for (const p of [host, guest]) await settled(p.page);
    await play(host, guest, ['e2e4', 'e7e5']); // the first tap lands
    if (viewport.width === 390) {
      await host.page.screenshot({ path: join(SHOTS, `11-host-together-${size}.png`) });
      await guest.page.screenshot({ path: join(SHOTS, `12-guest-together-${size}.png`) });
    }
    noErrors(host, guest);
  });
}

/** A relay connection the test can cut and give back. */
function cuttable() {
  const line = { down: false, cut: null };
  line.relay = (page) =>
    page.routeWebSocket(/\/r\//, (ws) => {
      if (line.down) return ws.close({ code: 1001 });
      const server = ws.connectToServer();
      line.cut = async () => {
        line.down = true;
        await server.close({ code: 1000 });
        await ws.close({ code: 1001 });
      };
    });
  return line;
}

/** The host's connection drops, the guest moves, the host catches up. */
async function catchUp(line, host, guest, uci) {
  await line.cut();
  await host.page.waitForFunction(() => /Spojení vypadlo/.test(document.querySelector('.friend-text').textContent));
  const n = await plies(guest.page);
  await clickSquare(guest, uci.slice(0, 2));
  await clickSquare(guest, uci.slice(2, 4));
  await guest.page.waitForFunction((want) => document.querySelectorAll('.move-list li > span.san').length === want, n + 1);
  line.down = false;
}
const caughtUp = (p, n) => p.page.waitForFunction((want) => document.querySelectorAll('.move-list li > span.san').length === want, n, { timeout: 20000 });

const SEASON = '2026-12-15';

test('new', 'a random character stays through a dropped connection with a move, and through a reload', async (browser) => {
  const line = cuttable();
  const host = await player(browser, { date: SEASON, color: 'w', relay: line.relay }); // seasonal default: random
  const guest = await player(browser, { date: SEASON, animal: 'mysky', local: { 'skm.season.vanoce': 'off' } });
  await pair(host, guest);
  await sleep(800);
  const mine = (await view(host.page)).white;
  const check = async (label) => {
    await sleep(800);
    const own = (await view(host.page)).white;
    assert(own === mine, `${label}: own character ${mine} became ${own}`);
    await shows(guest, mine, 'mysky', `${label}, on the friend's board`);
  };
  let n = 0;
  for (const [ours, theirs] of [['e2e4', 'e7e5'], ['g1f3', 'b8c6'], ['f1c4', 'g8f6']]) {
    await clickSquare(host, ours.slice(0, 2));
    await clickSquare(host, ours.slice(2, 4));
    await caughtUp(guest, n + 1);
    await catchUp(line, host, guest, theirs);
    n += 2;
    await caughtUp(host, n);
    await check(`after drop ${n / 2}`);
  }
  for (let i = 1; i <= 3; i++) {
    await host.page.reload();
    await ready(host.page);
    await caughtUp(host, n);
    await check(`after reload ${i}`);
  }
  noErrors(host, guest);
});

test('new', 'catching up after a dropped connection leaves the settings and the scroll alone', async (browser) => {
  const line = cuttable();
  const host = await player(browser, { animal: 'kocky', color: 'w', relay: line.relay, viewport: { width: 390, height: 664 } });
  const guest = await player(browser, { animal: 'mysky' });
  await pair(host, guest);
  await play(host, guest, ['e2e4']);
  await host.page.evaluate(() => {
    document.querySelector('details.settings').open = true;
    window.scrollTo(0, 500);
  });
  await sleep(500);
  const state = () => host.page.evaluate(() => ({ open: document.querySelector('details.settings').open, y: Math.round(window.scrollY) }));
  const before = await state();
  await catchUp(line, host, guest, 'e7e5');
  await caughtUp(host, 2);
  await sleep(1000);
  const after = await state();
  assert(after.open && Math.abs(after.y - before.y) <= 1, `catching up moved the page: ${JSON.stringify([before, after])}`);
  await host.page.screenshot({ path: join(SHOTS, '13-host-caught-up-390x664.png') });
  noErrors(host, guest);
});

// --- old client, new relay ---------------------------------------------------------------

for (const [hostBuild, guestBuild] of [['new', 'old'], ['old', 'new']]) {
  test('new', `new relay: ${hostBuild} host and ${guestBuild} guest play to the end and a rematch`, async (browser) => {
    const host = await player(browser, { build: hostBuild, animal: 'kocky', opponent: 'had', color: 'w' });
    const guest = await player(browser, { build: guestBuild, animal: 'mysky', opponent: 'slepice' });
    await pair(host, guest);
    const fresh = hostBuild === 'new' ? host : guest;
    const stale = hostBuild === 'new' ? guest : host;
    const staleView = await view(stale.page);
    await play(host, guest, FOOLS_MATE.slice(0, 2));
    await choose(fresh, 'select.animal', 'vosy'); // the old client gets a message it does not know
    await sleep(800);
    await play(host, guest, FOOLS_MATE.slice(2));
    const now = await view(stale.page);
    assert(now.white === staleView.white && now.black === staleView.black, `old client changed: ${JSON.stringify([staleView, now])}`);
    for (const p of [host, guest]) assert(!(await view(p.page)).matchup.includes('Kamarád:'), 'a friend character with an old client');
    await rematch(host, guest);
    await play(guest, host, ['e2e4', 'e7e5']);
    for (const p of [host, guest]) await p.page.waitForFunction(() => /^Hraješ s kamarádem/.test(document.querySelector('.friend-text').textContent));
    await shot(fresh, `08-new-client-vs-old-${hostBuild}-host`);
    noErrors(host, guest);
  });
}

// --- new client, old relay ---------------------------------------------------------------

test('old', 'old relay: two new clients play to the end and a rematch, without the friend’s character', async (browser) => {
  const host = await player(browser, { animal: 'kocky', opponent: 'had', color: 'w' });
  const guest = await player(browser, { animal: 'mysky', opponent: 'slepice' });
  await pair(host, guest);
  await shows(host, 'kocky', 'had', 'host on the old relay');
  await play(host, guest, FOOLS_MATE.slice(0, 2));
  await choose(host, 'select.animal', 'vosy');
  await choose(guest, 'select.animal', 'lamy');
  await sleep(800);
  await play(host, guest, FOOLS_MATE.slice(2));
  await rematch(host, guest);
  await play(guest, host, ['e2e4', 'e7e5']);
  for (const p of [host, guest]) {
    assert(!p.sent.some((f) => f.includes('"t":"animal"')), 'a character change was sent to a relay that does not take it');
    assert(!(await view(p.page)).matchup.includes('Kamarád:'), 'a friend character from an old relay');
    await p.page.waitForFunction(() => /^Hraješ s kamarádem/.test(document.querySelector('.friend-text').textContent));
  }
  await shot(host, '09-old-relay-host');
  noErrors(host, guest);
});

// --- run -------------------------------------------------------------------------------

mkdirSync(SHOTS, { recursive: true });
const port = await freePort();
console.log(`building the new and the old (${OLD_REF}) client for a relay on port ${port}…`);
build(ROOT, join(WORK, 'new'), port);
checkoutOld();
build(OLD_SRC, join(WORK, 'old'), port);

const only = process.argv[2];
const selected = tests.filter((t) => !only || t.name.includes(only));
assert(selected.length > 0, `no test matches "${only}"`);
const browser = await launchBrowser();
let failed = 0;
try {
  for (const which of ['new', 'old']) {
    const group = selected.filter((t) => t.relay === which);
    if (group.length === 0) continue;
    const relay = await startRelay(join(which === 'new' ? ROOT : OLD_SRC, 'worker'), port);
    try {
      for (const t of group) {
        const started = Date.now();
        try {
          await t.fn(browser, { port });
          console.log(`  ✓ ${t.name} (${Date.now() - started} ms)`);
        } catch (err) {
          failed++;
          console.log(`  ✗ ${t.name}\n      ${err instanceof Error ? err.message : err}`);
        }
        for (const p of opened.splice(0)) await p.context.close();
      }
    } finally {
      await relay.stop();
    }
  }
} finally {
  await browser.close();
}
console.log(failed === 0 ? `\nFriend game: all ${selected.length} passed (screenshots: ${SHOTS})` : `\nFriend game: ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
