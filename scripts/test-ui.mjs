/**
 * UI smoke suite (U1 item 0a): the built app (`vite preview` of dist/) in the installed Edge
 * via playwright-core. Run with `npm run test:ui` (builds first). Each test gets a fresh
 * browser context, i.e. empty storage = a genuinely new user unless a fixture is seeded.
 *
 * `node scripts/test-ui.mjs --devsite` runs the seasonal (theme switch) tests against a dev-site build
 * (`vite build --mode devsite --outDir dist-devsite`), which previews the next season (Christmas at the
 * fixed test date 15 Oct); `npm run test:ui` does both. The plain run covers the windows with a fake clock
 * and the `?datum=` / `?sezona=` override (Masopust).
 *
 * Nothing here talks to the friend relay: the Kamarád test only opens and cancels the card.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { Chess } from 'chess.js';
import { startPreview, launchBrowser, newPage } from './ui-harness.mjs';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

/** Top / bottom of an element relative to the viewport, and the viewport height. */
function rectOf(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, height: r.height, vh: window.innerHeight };
  }, selector);
}

/**
 * Records where the app last asked the window to scroll (`{ top }`, the form `revealBoard` uses); a
 * scroll by the test itself (numbers) forgets it.
 */
const watchScroll = (page) => page.evaluate(() => {
  const scrollTo = window.scrollTo.bind(window);
  window.__appScroll = null;
  window.scrollTo = (...args) => {
    window.__appScroll = typeof args[0]?.top === 'number' ? args[0].top : null;
    scrollTo(...args);
  };
});

/**
 * The whole board is on screen once the app's scroll has arrived. A smooth scroll moves only when the
 * browser produces frames, and on a busy PC they can stop for seconds, so this waits for the scroll
 * itself and not for a fixed time; the timeout only guards against a hang. The app has to ask for that
 * scroll within 60 frames: a busy PC delays its frames and its request alike, a late app does not.
 */
async function assertBoardInView(page, label) {
  await page.evaluate(() => (window.__framesUnasked = 0));
  try {
    await page.waitForFunction(() => {
      const r = document.querySelector('.board').getBoundingClientRect();
      const inView = r.top >= -1 && r.bottom <= window.innerHeight + 1;
      if (window.__appScroll === null) {
        if (!inView && ++window.__framesUnasked > 60) throw new Error('the app did not ask for a scroll within 60 frames');
        return inView;
      }
      const end = Math.min(window.__appScroll, document.documentElement.scrollHeight - window.innerHeight);
      if (!inView || Math.abs(window.scrollY - end) > 1) return false;
      window.__appScroll = null;
      return true;
    }, null, { polling: 'raf', timeout: 20000 });
  } catch (err) {
    const state = await page.evaluate(() => ({ scrollY: window.scrollY, asked: window.__appScroll, vh: window.innerHeight }));
    const why = err.message.split('\n')[0];
    throw new Error(`${label}: board not in view (${JSON.stringify({ ...(await rectOf(page, '.board')), ...state })}): ${why}`);
  }
}

async function visible(page, selector) {
  return page.locator(selector).first().isVisible();
}

async function plies(page) {
  return page.locator('.move-list li > span.san').count();
}

/** Clicks a square (white at the bottom unless `black`). */
async function clickSquare(page, square, black = false) {
  const box = await page.locator('.board').boundingBox();
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const col = black ? 7 - file : file;
  const row = black ? rank : 7 - rank;
  const size = box.width / 8;
  await page.mouse.click(box.x + (col + 0.5) * size, box.y + (row + 0.5) * size);
}

/** A click-click move; waits until ▶ Hrát (if shown) lets the second tap through. */
async function move(page, from, to) {
  await clickSquare(page, from);
  await page.waitForFunction(() => {
    const b = document.querySelector('.board-start');
    return !b || b.hidden || b.classList.contains('see-through');
  });
  await clickSquare(page, to);
}

async function load(page, url) {
  await page.goto(url);
  // The piece sets (and with them the first real game) are ready once the side select is filled.
  await page.waitForFunction(() => document.querySelectorAll('select.side option').length > 0 && document.querySelector('select.animal option') !== null);
  await watchScroll(page);
  await page.waitForTimeout(300);
}

const storageOf = (page, key) => page.evaluate((k) => localStorage.getItem(k), key);

// ---------------------------------------------------------------------------------------

test('new user, desktop 1366×768: beginner defaults, ▶ Hrát on the board, start', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop');
  await load(page, url);
  assert((await storageOf(page, 'skm.uiVersion')) === '2', 'uiVersion marker not written');
  assert((await page.inputValue('select.side')) === 'w', 'new user colour is not bílá');
  assert((await page.inputValue('select.difficulty')) === '1', 'new user difficulty is not 1');
  assert(JSON.parse(await storageOf(page, 'skm.puzzles')).band === 'zacatecnik', 'new user puzzle band is not začátečník');
  assert(await visible(page, '.board-start'), '▶ Hrát not shown before the game');
  const btn = await rectOf(page, '.board-start');
  assert(btn.bottom <= btn.vh, '▶ Hrát below the fold');
  assert(!(await visible(page, '.buttons .new-game')), 'Nová hra shown in the pre-game');
  await page.click('.board-start');
  await page.waitForSelector('.board-start', { state: 'hidden' });
  assert(!(await page.locator('details.settings').evaluate((d) => d.open)), 'settings not folded after Hrát');
  await assertBoardInView(page, 'after Hrát');
  // As white: a move, the engine's answer, the take-back label.
  await clickSquare(page, 'e2');
  await clickSquare(page, 'e4');
  await page.waitForFunction(() => document.querySelectorAll('.move-list li > span.san').length >= 2, null, { timeout: 20000 });
  const undo = (await page.textContent('.buttons .undo')) ?? '';
  assert(/^↶ Vrátit tah/.test(undo), `undo label is "${undo}"`);
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('new user, phone 375×812: ▶ Hrát in the first viewport, board in view after start', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'mobile');
  await load(page, url);
  const btn = await rectOf(page, '.board-start');
  assert(btn && btn.bottom <= 640, `▶ Hrát too low on a phone (${JSON.stringify(btn)})`);
  await page.evaluate(() => window.scrollTo(0, 600)); // the child scrolled down to the settings
  await page.waitForTimeout(100);
  await page.evaluate(() => document.querySelector('.board-start').click());
  await assertBoardInView(page, 'phone after Hrát');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('small phone 360×640: ▶ Hrát above the real fold (≈560 px)', async ({ browser, url }) => {
  const { page, context } = await newPage(browser, 'smallPhone');
  await load(page, url);
  const btn = await rectOf(page, '.board-start');
  assert(btn && btn.bottom <= 560, `▶ Hrát at ${JSON.stringify(btn)}`);
  const trust = await rectOf(page, '.trust');
  assert(trust && trust.top < trust.vh * 1.2, `trust line far down (${JSON.stringify(trust)})`);
  await context.close();
});

const FIXTURE = {
  'skm.color': 'b',
  'skm.difficulty': '5',
  'skm.moveFeedback': 'on',
  'skm.undoLimit': 'unlimited',
  'skm.intro': 'off',
  'skm.pieceDrop': 'off',
  'skm.sounds': 'off',
  'skm.animal': 'kocky',
  'skm.opponent': 'had',
  'skm.pieceFamily': 'hlavy',
  'skm.christmas': 'off', // stored Standardní: the saved characters stay in force inside the season too
  'skm.puzzles': JSON.stringify({ band: 'stredni', theme: null, solved: {} }),
  'skm.lessons': JSON.stringify({ done: [] }),
};

test('existing user (every setting stored): nothing changes, survives a reload; black starts', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop', { local: FIXTURE });
  await load(page, url);
  const check = async (when) => {
    assert((await storageOf(page, 'skm.uiVersion')) === '2', `${when}: uiVersion not written`);
    for (const [k, v] of Object.entries(FIXTURE)) assert((await storageOf(page, k)) === v, `${when}: ${k} changed to ${await storageOf(page, k)}`);
    assert((await page.inputValue('select.side')) === 'b', `${when}: colour`);
    assert((await page.inputValue('select.difficulty')) === '5', `${when}: difficulty`);
    assert((await page.inputValue('select.feedback')) === 'on', `${when}: feedback`);
    assert((await page.inputValue('select.undo-limit')) === 'unlimited', `${when}: undo limit`);
    assert((await page.inputValue('select.intro-setting')) === 'off', `${when}: intro`);
    assert((await page.inputValue('select.drop-setting')) === 'off', `${when}: piece drop`);
    assert((await page.inputValue('select.sound-setting')) === 'off', `${when}: sounds`);
    assert((await page.inputValue('select.animal')) === 'kocky', `${when}: animal`);
    assert((await page.inputValue('select.opponent')) === 'had', `${when}: opponent`);
  };
  await check('first load');
  await load(page, url); // reload
  await check('after reload');
  // Black: before, nothing happened until the child found `Hrát!`; now the board button starts it.
  await page.click('.board-start');
  await page.waitForFunction(() => document.querySelectorAll('.move-list li > span.san').length >= 1, null, { timeout: 20000 });
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('existing user with one unrelated key: old defaults kept (náhodně, 3, lehké)', async ({ browser, url }) => {
  const { page, context } = await newPage(browser, 'desktop', { local: { 'skm.sounds': 'on' } });
  await load(page, url);
  assert((await page.inputValue('select.side')) === 'random', 'colour changed for an existing user');
  assert((await page.inputValue('select.difficulty')) === '3', 'difficulty changed for an existing user');
  assert((await storageOf(page, 'skm.color')) === 'random', 'old colour not frozen');
  assert(JSON.parse(await storageOf(page, 'skm.puzzles')).band === 'lehke', 'old puzzle band not frozen');
  await context.close();
});

test('existing user known only by a saved game (IndexedDB): old defaults kept', async ({ browser, url }) => {
  const { page, context } = await newPage(browser, 'desktop');
  await page.goto(`${url}soukromi.html`);
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('skm', 2);
        req.onupgradeneeded = () => {
          const db = req.result;
          db.createObjectStore('userSets', { keyPath: 'id' });
          db.createObjectStore('games', { keyPath: 'id' }).createIndex('playedAt', 'playedAt');
        };
        req.onsuccess = () => {
          const tx = req.result.transaction('games', 'readwrite');
          tx.objectStore('games').put({ id: 'test-1', playedAt: Date.now(), startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', sans: ['e4'], result: '*', humanColor: 'w', white: 'a', black: 'b', plies: [null], source: 'app', level: 3 });
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      }),
  );
  await load(page, url);
  assert((await page.inputValue('select.side')) === 'random', 'colour changed for a user with saved games');
  assert((await page.inputValue('select.difficulty')) === '3', 'difficulty changed for a user with saved games');
  assert((await storageOf(page, 'skm.uiVersion')) === '2', 'uiVersion not written');
  await context.close();
});

test('season test date: deleting a saved game there does not touch the stored one', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'mobile');
  await page.goto(`${url}soukromi.html`);
  const games = (put) =>
    page.evaluate(
      (record) =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open('skm', 2);
          req.onupgradeneeded = () => {
            req.result.createObjectStore('userSets', { keyPath: 'id' });
            req.result.createObjectStore('games', { keyPath: 'id' }).createIndex('playedAt', 'playedAt');
          };
          req.onsuccess = () => {
            const tx = req.result.transaction('games', 'readwrite');
            if (record) tx.objectStore('games').put(record);
            const count = tx.objectStore('games').count();
            tx.oncomplete = () => {
              req.result.close();
              resolve(count.result);
            };
            tx.onerror = () => reject(tx.error);
          };
          req.onerror = () => reject(req.error);
        }),
      put,
    );
  await games({ id: 'test-1', playedAt: Date.now(), startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', sans: ['e4'], result: '*', humanColor: 'w', white: 'a', black: 'b', plies: [null], source: 'app', level: 3 });
  page.on('dialog', (d) => void d.accept());
  for (const [query, left] of [['?datum=2027-01-26', 1], ['?datum=&sezona=', 0]]) {
    await load(page, `${url}${query}`);
    await page.click('button.games');
    await page.locator('.games-delete').first().click();
    await page.waitForTimeout(500);
    assert((await games(null)) === left, `${query}: ${await games(null)} stored games, expected ${left}`);
  }
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('mid-game Úlohy asks first; "Ne" keeps the game, "Ano" starts a puzzle (no undo, board in view)', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'mobile');
  await load(page, url);
  await move(page, 'e2', 'e4');
  await page.waitForFunction(() => document.querySelectorAll('.move-list li > span.san').length >= 2, null, { timeout: 20000 });
  const before = await plies(page);
  await page.click('.buttons .puzzles');
  await page.waitForSelector('.confirm-bar');
  await page.click('.confirm-bar .confirm-no');
  await page.waitForTimeout(300);
  assert((await plies(page)) === before, 'the game was thrown away after "Ne"');
  assert(!(await visible(page, '.puzzle-panel')), 'puzzle panel opened after "Ne"');
  await page.click('.buttons .puzzles');
  await page.click('.confirm-bar .confirm-yes');
  await page.waitForSelector('.puzzle-panel:not([hidden])');
  await page.waitForFunction(() => /Úloha|Vyřešeno|To není/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 15000 });
  assert(!(await visible(page, '.buttons .undo')), 'undo shown in a puzzle');
  assert((await page.textContent('.puzzle-leave')) === 'Konec úloh', 'puzzle leave label');
  await assertBoardInView(page, 'puzzle start');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('Koncovky start (phone): panel, no undo, settings folded, board in view', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'mobile');
  await load(page, url);
  await page.click('.buttons .endgames');
  await page.waitForSelector('.endgame-panel:not([hidden])');
  await page.waitForTimeout(400);
  assert(!(await visible(page, '.buttons .undo')), 'undo shown in an ending');
  assert(!(await page.locator('details.settings').evaluate((d) => d.open)), 'settings open in an ending');
  await assertBoardInView(page, 'endgame start');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('Kampaň start (phone): game on at once, campaign bar, board in view', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'mobile');
  await load(page, url);
  await page.click('.buttons .campaign');
  await page.waitForSelector('dialog.campaign-dialog[open] .campaign-play');
  await page.click('dialog.campaign-dialog[open] .campaign-play');
  await page.waitForSelector('.campaign-bar:not([hidden])');
  await page.waitForSelector('.board-start', { state: 'hidden' });
  await assertBoardInView(page, 'campaign start');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('lesson start (phone): lesson panel, board in view, "◀ Krok zpět"', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'mobile');
  await load(page, url);
  await page.click('.buttons .lessons');
  await page.waitForSelector('dialog.course-map[open] .course-start');
  await page.click('dialog.course-map[open] .course-start');
  await page.waitForSelector('.lesson-panel:not([hidden])');
  await assertBoardInView(page, 'lesson start');
  assert((await page.textContent('.lesson-prev')) === '◀ Krok zpět', 'lesson step-back label');
  assert(!(await visible(page, '.board-start')), '▶ Hrát shown in a lesson');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('Kamarád: safety card with Vytvořit odkaz / Zrušit (no room is created)', async ({ browser, url }) => {
  const { page, context } = await newPage(browser, 'desktop');
  await load(page, url);
  await page.click('.buttons .friend');
  await page.waitForSelector('.friend-bar.friend-card:not([hidden])');
  const text = (await page.textContent('.friend-bar .friend-text')) ?? '';
  assert(/kterého znáš/.test(text) && /24 hodin/.test(text), `card text: ${text}`);
  assert((await page.textContent('.friend-bar .friend-cancel')) === 'Zrušit', 'cancel label');
  assert(await visible(page, '.friend-bar .friend-create'), 'no Vytvořit odkaz');
  await page.click('.friend-bar .friend-cancel');
  await page.waitForSelector('.friend-bar', { state: 'hidden' });
  await context.close();
});

test('▶ Hrát never stays see-through after the pre-game is set up again', async ({ browser, url }) => {
  const { page, context } = await newPage(browser, 'desktop');
  await load(page, url);
  await clickSquare(page, 'g1'); // a knight picked up
  await page.waitForSelector('.board-start.see-through');
  await page.selectOption('select.side', 'b'); // a new pre-game
  await page.waitForTimeout(300);
  assert(!(await page.locator('.board-start').evaluate((b) => b.classList.contains('see-through'))), 'button stuck see-through');
  await page.click('.board-start', { timeout: 3000 });
  await page.waitForSelector('.board-start', { state: 'hidden' });
  await context.close();
});

test('short laptop viewport 1280×600: the whole stage is reachable (no sticky board hiding rank 1)', async ({ browser, url }) => {
  const { page, context } = await newPage(browser, 'desktop');
  await page.setViewportSize({ width: 1280, height: 600 });
  await load(page, url);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(200);
  await page.evaluate(() => window.scrollTo(0, 150));
  await page.waitForTimeout(200);
  const r = await rectOf(page, '.stage');
  assert((await page.locator('.stage').evaluate((s) => getComputedStyle(s).position)) !== 'sticky', 'stage sticky on a short viewport');
  assert(r.top < 0, `stage did not scroll with the page (${JSON.stringify(r)})`);
  await context.close();
});

test('mid-game Kampaň asks first; Konec koncovek reopens the settings', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop');
  await load(page, url);
  await move(page, 'e2', 'e4');
  await page.waitForFunction(() => document.querySelectorAll('.move-list li > span.san').length >= 2, null, { timeout: 20000 });
  await page.click('.buttons .campaign');
  await page.click('dialog.campaign-dialog[open] .campaign-play');
  await page.waitForSelector('.confirm-bar');
  await page.waitForTimeout(100);
  assert(await page.evaluate(() => document.activeElement?.classList.contains('confirm-no')), 'focus not on „Ne, hrát dál“');
  await page.click('.confirm-bar .confirm-no');
  assert((await plies(page)) >= 2, 'game lost after "Ne"');
  assert(!(await visible(page, '.campaign-bar')), 'campaign started after "Ne"');
  await page.click('.buttons .endgames');
  await page.click('.confirm-bar .confirm-yes');
  await page.waitForSelector('.endgame-panel:not([hidden])');
  await page.click('.endgame-panel .puzzle-leave');
  await page.waitForTimeout(300);
  assert(await page.locator('details.settings').evaluate((d) => d.open), 'settings folded after Konec koncovek');
  assert(await visible(page, '.board-start'), '▶ Hrát missing after Konec koncovek');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

/** Opens the course map and starts the lesson whose title matches `title` exactly. */
async function startLesson(page, title) {
  await page.click('.buttons .lessons');
  await page.waitForSelector('dialog.course-map[open]');
  await page.click(`dialog.course-map[open] .course-start[aria-label="Začít: ${title}"]`);
  await lessonShown(page, title);
}

/** The panel shows this lesson (when switching lessons, the previous one is on it a moment longer). */
const lessonShown = (page, title) =>
  page.waitForFunction((t) => !document.querySelector('.lesson-panel').hidden && document.querySelector('.lesson-title').textContent.endsWith(`: ${t}`), title);

test('lesson video (mobile, portrait): ▶ Video opens the 9x16 clip, ✕ Zavřít returns focus', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'mobile');
  await load(page, url);
  await startLesson(page, 'Věž');
  assert(await visible(page, '.lesson-video-btn'), '▶ Video button missing for l1-vez');
  assert(/^▶ Video/.test((await page.textContent('.lesson-video-btn')) ?? ''), 'button label does not start with ▶ Video');
  await page.click('.lesson-video-btn');
  await page.waitForSelector('.video-player-dialog[open]');
  const src = await page.getAttribute('.video-player-video', 'src');
  const poster = await page.getAttribute('.video-player-video', 'poster');
  assert(src === 'https://videa.zvirecisachy.cz/lesson-video/l1-vez/l1-vez-9x16.mp4', `unexpected portrait src: ${src}`);
  assert(poster === 'https://videa.zvirecisachy.cz/lesson-video/l1-vez/l1-vez-poster-9x16.jpg', `unexpected portrait poster: ${poster}`);
  await page.click('.video-player-close');
  await page.waitForSelector('.video-player-dialog[open]', { state: 'hidden' });
  assert(await page.evaluate(() => document.activeElement?.classList.contains('lesson-video-btn')), 'focus did not return to ▶ Video');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('lesson video (desktop, landscape): ▶ Video opens the 16x9 clip; Escape closes it', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop');
  await load(page, url);
  await startLesson(page, 'Věž');
  await page.click('.lesson-video-btn');
  await page.waitForSelector('.video-player-dialog[open]');
  const src = await page.getAttribute('.video-player-video', 'src');
  assert(src === 'https://videa.zvirecisachy.cz/lesson-video/l1-vez/l1-vez-16x9.mp4', `unexpected landscape src: ${src}`);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.video-player-dialog[open]', { state: 'hidden' });
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('lesson video: the level test (Zkouška) never gets a ▶ Video button', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop');
  await load(page, url);
  await startLesson(page, 'Zkouška úrovně 1');
  assert(!(await visible(page, '.lesson-video-btn')), '▶ Video button shown for the level test');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

// --- the engine's .wasm pre-check (HEAD) on a slow, missing or absent network --------------

const ENGINE_WASM = '**/engine/*.wasm';
const ENGINE_FAILED = / — engine nedostupný, hrají dva hráči$/;

/**
 * Answers the pre-check's HEAD with `head(route)`; the download itself (GET) goes on as usual, or is
 * cut with `noDownload` so that only a cached copy can supply the engine. Counts both.
 */
async function routeEngine(context, head, { noDownload = false } = {}) {
  const seen = { head: 0, get: 0 };
  await context.route(ENGINE_WASM, (route) => {
    if (route.request().method() === 'HEAD') {
      seen.head++;
      return head(route);
    }
    seen.get++;
    return noDownload ? route.abort() : route.continue();
  });
  return seen;
}

/** Never answers: the app has to give up on the pre-check by itself. */
const heldBack = () => {};

/** Starts a game as white and plays e4; the engine has to answer (and not be reported unavailable). */
async function expectEngineReply(page) {
  await page.click('.board-start');
  await page.waitForSelector('.board-start', { state: 'hidden' });
  await move(page, 'e2', 'e4');
  await page.waitForFunction(
    () => !document.querySelector('.engine-retry').hidden || document.querySelectorAll('.move-list li > span.san').length >= 2,
    null,
    { timeout: 60000 },
  );
  assert(!(await visible(page, '.engine-retry')), `engine given up: "${await statusText(page)}"`);
}

/** `Zkusit znovu` and the usual sentence, long before the 90 s handshake timeout, with no download tried. */
async function expectEngineUnavailable(page, seen) {
  await page.waitForSelector('.engine-retry:not([hidden])', { timeout: 20000 });
  const status = await statusText(page);
  assert(ENGINE_FAILED.test(status), `status is "${status}"`);
  assert(seen.get === 0, `the engine was downloaded anyway (${seen.get}×)`);
}

test('engine pre-check held back, nothing cached: the engine still loads and answers', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop');
  const seen = await routeEngine(context, heldBack);
  await load(page, url);
  await expectEngineReply(page);
  assert(seen.head === 1 && seen.get === 1, `requests: ${JSON.stringify(seen)}`);
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

/** Loads the app with its service worker and checks that the engine ended up in its cache. */
async function loadWithCachedEngine(page, url) {
  await load(page, url);
  // The worker takes control only after its install, which also caches the engine. (No async
  // predicate for waitForFunction: the promise it returns already counts as true.)
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 60000 });
  const cached = await page.evaluate(async () => {
    const name = (await caches.keys()).find((n) => n.startsWith('skm-engine-'));
    return name !== undefined && (await (await caches.open(name)).keys()).some((r) => r.url.endsWith('.wasm'));
  });
  assert(cached, 'the engine is not cached after the install');
}

test('engine pre-check held back or offline, engine cached: the game starts from the cache', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop', { serviceWorkers: 'allow' });
  await loadWithCachedEngine(page, url);
  const seen = await routeEngine(context, heldBack, { noDownload: true });
  await load(page, url); // reload: the worker is in charge from the first request
  await expectEngineReply(page);
  assert(seen.head === 1 && seen.get === 0, `requests: ${JSON.stringify(seen)}`);
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.setOffline(true);
  await page.evaluate(() => localStorage.removeItem('skm.savedGame')); // a fresh game, no resume offer
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('select.side option').length > 0);
  await page.waitForSelector('.board-start:not([hidden])');
  await expectEngineReply(page);
  await context.close();
});

test('engine cached from a compressed answer: starts offline', async ({ browser, url }) => {
  const { page, context } = await newPage(browser, 'desktop', { serviceWorkers: 'allow' });
  await loadWithCachedEngine(page, url);
  // The live site sends the .wasm gzipped: the cached answer keeps `content-encoding` and the
  // compressed content-length, its body is the decoded file. `vite preview` does not compress.
  await page.evaluate(async () => {
    const name = (await caches.keys()).find((n) => n.startsWith('skm-engine-'));
    const cache = await caches.open(name);
    const request = (await cache.keys()).find((r) => r.url.endsWith('.wasm'));
    const body = await (await cache.match(request)).arrayBuffer();
    const headers = { 'content-type': 'application/wasm', 'content-encoding': 'gzip', 'content-length': '700000' };
    await cache.put(request, new Response(body, { headers }));
  });
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('.board-start:not([hidden])');
  await expectEngineReply(page);
  await context.close();
});

test('engine file missing, HEAD answers 404 only after 8 s: reported without waiting for the handshake', async ({ browser, url }) => {
  const { page, context } = await newPage(browser, 'desktop');
  await context.route(ENGINE_WASM, (route) => {
    const answer = () => route.fulfill({ status: 404 }).catch(() => {}); // the context may be gone
    if (route.request().method() === 'HEAD') setTimeout(answer, 8000);
    else answer();
  });
  await load(page, url);
  await page.waitForSelector('.engine-retry:not([hidden])', { timeout: 20000 });
  const status = await statusText(page);
  assert(ENGINE_FAILED.test(status), `status is "${status}"`);
  await context.close();
});

test('engine file missing (HTTP 404): reported at once as unavailable', async ({ browser, url }) => {
  const { page, context } = await newPage(browser, 'desktop');
  const seen = await routeEngine(context, (route) => route.fulfill({ status: 404 }));
  await load(page, url);
  await expectEngineUnavailable(page, seen);
  await context.close();
});

test('engine unreachable offline with nothing cached: reported at once as unavailable', async ({ browser, url }) => {
  const { page, context } = await newPage(browser, 'desktop');
  const seen = await routeEngine(context, (route) => route.abort('internetdisconnected'));
  await load(page, url);
  await expectEngineUnavailable(page, seen);
  await context.close();
});

// --- resume a game after the page was closed (skm.savedGame) -----------------------------

const movesText = (page) => page.locator('.move-list').innerText();
const statusText = (page) => page.locator('.status').innerText();

/** Plays e4, waits for the engine's answer, sets level 4; returns what a resumed game must match. */
async function playOpening(page) {
  await page.selectOption('select.difficulty', '4');
  await move(page, 'e2', 'e4');
  await page.waitForFunction(() => document.querySelectorAll('.move-list li > span.san').length >= 2, null, { timeout: 20000 });
  await page.waitForFunction(() => /Na tahu: bílý/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 5000 });
  return { moves: await movesText(page), status: await statusText(page), count: await plies(page) };
}

for (const viewport of ['desktop', 'mobile']) {
  test(`resume (${viewport}): a game in progress survives closing the tab; Pokračovat restores position, side to move and level`, async ({ browser, url }) => {
    const { page, context, errors } = await newPage(browser, viewport);
    await load(page, url);
    assert((await storageOf(page, 'skm.savedGame')) === null, 'a saved game exists before any move');
    const before = await playOpening(page);
    const saved = JSON.parse(await storageOf(page, 'skm.savedGame'));
    assert(saved.sans.length === before.count && saved.level === 4 && saved.humanColor === 'w', `saved state wrong: ${JSON.stringify(saved)}`);
    await page.close(); // the child closes the tab
    const page2 = await context.newPage();
    page2.on('pageerror', (e) => errors.push(String(e)));
    await load(page2, url);
    await page2.waitForSelector('.resume-dialog[open]', { timeout: 10000 });
    assert(/Hraješ za bílé/.test(await page2.locator('.resume-dialog').innerText()), 'resume dialog text');
    assert((await storageOf(page2, 'skm.savedGame')) !== null, 'the saved game was wiped by the fresh board');
    await page2.click('.resume-yes');
    await page2.waitForSelector('.resume-dialog[open]', { state: 'hidden' });
    await page2.waitForFunction((n) => document.querySelectorAll('.move-list li > span.san').length === n, before.count);
    assert((await movesText(page2)) === before.moves, 'moves differ after resume');
    // The engine may still be loading ("načítám engine…") on a busy machine; the settled status must match.
    await page2.waitForFunction((t) => document.querySelector('.status')?.textContent?.trim() === t.trim(), before.status, { timeout: 20000 }).catch(() => {});
    assert((await statusText(page2)) === before.status, `status differs: ${await statusText(page2)}`);
    assert((await page2.inputValue('select.difficulty')) === '4', 'difficulty differs after resume');
    assert(!(await visible(page2, '.board-start')), '▶ Hrát shown on a resumed game');
    // And the game is playable on: a move, the engine answers, still saved.
    await move(page2, 'g1', 'f3');
    await page2.waitForFunction((n) => document.querySelectorAll('.move-list li > span.san').length >= n + 2, before.count, { timeout: 20000 });
    assert(JSON.parse(await storageOf(page2, 'skm.savedGame')).sans.length >= before.count + 2, 'game not saved after the move that followed the resume');
    assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
    await context.close();
  });
}

test('resume: in the Christmas season the randomly drawn characters come back', async ({ browser, url }) => {
  const characters = (p) => p.evaluate(() => [...document.documentElement.classList].filter((c) => /-(white|black)-/.test(c)).sort().join(' '));
  for (let run = 0; run < 3; run++) {
    const { page, context, errors } = await newPage(browser, 'mobile', { date: '2026-12-19' });
    await load(page, url);
    await playOpening(page);
    const before = await characters(page);
    assert(before.length > 0, 'no character classes on <html>');
    await page.close();
    const page2 = await context.newPage();
    page2.on('pageerror', (e) => errors.push(String(e)));
    await load(page2, url);
    await page2.waitForSelector('.resume-dialog[open]', { timeout: 10000 });
    await page2.click('.resume-yes');
    await page2.waitForSelector('.resume-dialog[open]', { state: 'hidden' });
    await page2.waitForFunction(() => document.querySelectorAll('.move-list li > span.san').length > 0);
    assert((await characters(page2)) === before, `characters differ after resume: ${before} -> ${await characters(page2)}`);
    assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
    await context.close();
  }
});

test('resume: "Nová hra" forgets the saved game; the next visit offers nothing', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop');
  await load(page, url);
  await playOpening(page);
  await page.close();
  const page2 = await context.newPage();
  page2.on('pageerror', (e) => errors.push(String(e)));
  await load(page2, url);
  await page2.waitForSelector('.resume-dialog[open]', { timeout: 10000 });
  await page2.click('.resume-no');
  await page2.waitForSelector('.resume-dialog[open]', { state: 'hidden' });
  assert((await storageOf(page2, 'skm.savedGame')) === null, 'saved game kept after Nová hra');
  assert((await plies(page2)) === 0, 'the board is not fresh after Nová hra');
  assert(await visible(page2, '.board-start'), '▶ Hrát missing after Nová hra');
  await page2.close();
  const page3 = await context.newPage();
  await load(page3, url);
  await page3.waitForTimeout(500);
  assert(!(await visible(page3, '.resume-dialog')), 'dialog offered again after Nová hra');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('resume: a resigned game is not offered; the key is gone', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop');
  await load(page, url);
  await playOpening(page);
  assert((await storageOf(page, 'skm.savedGame')) !== null, 'not saved mid-game');
  await page.click('.resign');
  await page.click('.resign');
  await page.waitForFunction(() => localStorage.getItem('skm.savedGame') === null, null, { timeout: 5000 });
  await page.close();
  const page2 = await context.newPage();
  await load(page2, url);
  await page2.waitForTimeout(500);
  assert(!(await visible(page2, '.resume-dialog')), 'resigned game offered');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('resume: playing black — the engine opened, the saved game resumes as black', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop', { local: { 'skm.color': 'b' } });
  await load(page, url);
  await page.click('.board-start');
  await page.waitForFunction(() => document.querySelectorAll('.move-list li > span.san').length >= 1, null, { timeout: 20000 });
  await page.waitForFunction(() => /Na tahu: černý/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 5000 });
  const saved = JSON.parse(await storageOf(page, 'skm.savedGame'));
  assert(saved.humanColor === 'b' && saved.sans.length === 1, `saved state wrong: ${JSON.stringify(saved)}`);
  const moves = await movesText(page);
  await page.close();
  const page2 = await context.newPage();
  await load(page2, url);
  await page2.waitForSelector('.resume-dialog[open]', { timeout: 10000 });
  assert(/Hraješ za černé/.test(await page2.locator('.resume-dialog').innerText()), 'dialog colour');
  await page2.click('.resume-yes');
  await page2.waitForSelector('.resume-dialog[open]', { state: 'hidden' });
  assert((await movesText(page2)) === moves, 'moves differ');
  assert(/Na tahu: černý/.test(await statusText(page2)), `status: ${await statusText(page2)}`);
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('resume: corrupt or illegal saved data is ignored without errors', async ({ browser, url }) => {
  for (const junk of ['{not json', JSON.stringify({ v: 1, savedAt: Date.now(), sans: ['e4', 'e4'], humanColor: 'w', twoPlayer: false, level: 3, undosLeft: null, plies: [], opponent: null })]) {
    const { page, context, errors } = await newPage(browser, 'desktop', { local: { 'skm.savedGame': junk } });
    await load(page, url);
    await page.waitForTimeout(500);
    assert(!(await visible(page, '.resume-dialog')), 'dialog offered for junk');
    assert(await visible(page, '.board-start'), '▶ Hrát missing with junk saved');
    assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
    await context.close();
  }
});

// ---------------------------------------------------------------------------------------

const themeTests = [];
const themeTest = (name, fn) => themeTests.push({ name, fn });

const optionValues = (page, selector) => page.$$eval(`${selector} option`, (os) => os.map((o) => o.value));
const SEASONAL_IDS = ['kapri', 'pernicci', 'jezulatka', 'andele', 'certi', 'ovecky', 'ozdoby', 'darecky', 'jedlicky', 'cukrovi'];
const isSeasonal = (id) => SEASONAL_IDS.includes(id);
const htmlHas = (page, cls) => page.evaluate((c) => document.documentElement.classList.contains(c), cls);

themeTest('theme switch: Vánoční shows only seasonal characters, Standardní only ordinary ones; each theme keeps its own choice', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop');
  await load(page, url);
  await page.evaluate(() => (document.querySelector('details.settings').open = true));
  assert(await visible(page, '.season-setting'), 'theme switch hidden on the dev site');
  assert((await page.textContent('.season-setting')).trim().includes('Vánoce'), 'label is not "Vánoce"');
  assert((await page.getAttribute('input.season-switch', 'role')) === 'switch' && (await page.getAttribute('input.season-switch', 'type')) === 'checkbox', 'theme control is not a checkbox switch');
  // Default: Vánoční, a random player, a fir-green board, only seasonal characters.
  assert((await page.isChecked('input.season-switch')), 'default theme is not Vánoční');
  assert((await page.inputValue('select.animal')) === 'random', 'default Christmas player is not random');
  assert(await htmlHas(page, 'skm-board-vanoce'), 'no fir-green board in the Christmas theme');
  const xmasAnimals = (await optionValues(page, 'select.animal')).filter((v) => v !== 'random');
  const xmasOpponents = (await optionValues(page, 'select.opponent')).filter((v) => v !== 'random');
  assert(xmasAnimals.length > 0 && xmasAnimals.every(isSeasonal), `Christmas player picker has ordinary characters: ${xmasAnimals}`);
  assert(xmasOpponents.length > 0 && xmasOpponents.every(isSeasonal), `Christmas opponent picker has ordinary characters: ${xmasOpponents}`);
  await page.selectOption('select.animal', 'andele');
  // Standardní: ordinary characters only, normal board, own remembered choice.
  await page.uncheck('input.season-switch');
  assert((await storageOf(page, 'skm.season.vanoce')) === 'off', 'skm.season.vanoce not "off" for Standardní');
  assert(!(await htmlHas(page, 'skm-board-vanoce')), 'fir-green board stays in the standard theme');
  const stdAnimals = await optionValues(page, 'select.animal');
  assert(stdAnimals.length > 0 && !stdAnimals.some(isSeasonal), `standard player picker has seasonal characters: ${stdAnimals}`);
  assert(!stdAnimals.includes('random'), 'standard player picker offers random (the campaign needs a fixed character)');
  assert((await optionValues(page, 'select.opponent')).every((v) => !isSeasonal(v)), 'standard opponent picker has seasonal characters');
  await page.selectOption('select.animal', 'kocky');
  await page.selectOption('select.opponent', 'had');
  // Back to Vánoční: the Christmas choice is restored, the standard keys are untouched.
  await page.check('input.season-switch');
  assert((await storageOf(page, 'skm.season.vanoce')) === 'on', 'skm.season.vanoce not "on" for Vánoční');
  assert((await page.inputValue('select.animal')) === 'andele', 'Christmas player choice not restored');
  assert((await page.inputValue('select.opponent')) === 'random', 'Christmas opponent preference not random');
  assert((await storageOf(page, 'skm.animal')) === 'kocky' && (await storageOf(page, 'skm.animal.season.vanoce')) === 'andele', 'per-theme storage keys wrong');
  await page.uncheck('input.season-switch');
  assert((await page.inputValue('select.animal')) === 'kocky' && (await page.inputValue('select.opponent')) === 'had', 'standard choices not restored');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

themeTest('Christmas theme: a random player character is drawn from the seasonal ones, stays put within a game, never mirrors a chosen opponent', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop', { local: { 'skm.color': 'w' } });
  const whiteOf = () => page.evaluate(() => [...document.documentElement.classList].find((c) => c.startsWith('skm-white-'))?.slice('skm-white-'.length));
  const seen = new Set();
  for (let i = 0; i < 8; i++) {
    await load(page, url); // waits until the first game has started (its startGame draws the player)
    await page.waitForFunction(() => (document.querySelector('.matchup')?.textContent ?? '').includes('Ty: '));
    const me = await whiteOf();
    assert(isSeasonal(me), `random Christmas player is not seasonal: ${me}`);
    assert((await page.inputValue('select.animal')) === 'random', 'player select does not show náhodně');
    assert((await page.textContent('.matchup')).includes('Ty: '), 'matchup line missing');
    seen.add(me);
  }
  assert(seen.size >= 2, `random player never changed over 8 loads: ${[...seen]}`);
  // Re-renders (an opponent change) keep the drawn player; a chosen opponent is never mirrored.
  await page.evaluate(() => (document.querySelector('details.settings').open = true));
  const me = await whiteOf();
  const other = SEASONAL_IDS.find((id) => id !== me);
  await page.selectOption('select.opponent', other);
  assert((await whiteOf()) === me, 'opponent change re-drew the random player');
  await page.selectOption('select.opponent', me);
  assert((await whiteOf()) !== me, 'random player mirrors the chosen opponent');
  assert((await storageOf(page, 'skm.animal.season.vanoce')) === null || (await storageOf(page, 'skm.animal.season.vanoce')) === 'random', 'random preference stored wrong');
  await page.selectOption('select.opponent', 'random');
  await page.selectOption('select.animal', 'certi');
  for (let i = 0; i < 6; i++) {
    await page.selectOption('select.animal', 'random');
    const opp = await page.evaluate(() => [...document.documentElement.classList].find((c) => c.startsWith('skm-black-'))?.slice('skm-black-'.length));
    assert((await whiteOf()) !== opp, `choosing náhodně drew the current opponent: ${opp}`);
    await page.selectOption('select.animal', 'certi');
  }
  await page.selectOption('select.animal', 'random');
  assert((await storageOf(page, 'skm.animal.season.vanoce')) === 'random', 'choosing náhodně is not stored');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

themeTest('theme switch: a stored on/off from the earlier switch carries over (off = Standardní)', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop', { local: { 'skm.christmas': 'off', 'skm.animal': 'kocky' } });
  await load(page, url);
  assert(!(await page.isChecked('input.season-switch')), 'stored "off" is not Standardní');
  assert((await page.inputValue('select.animal')) === 'kocky', 'standard player not kept');
  assert(!(await htmlHas(page, 'skm-board-vanoce')), 'fir-green board despite Standardní');
  // An old seasonal character in skm.animal was the Christmas choice: it moves to the Christmas theme.
  const old = await newPage(browser, 'desktop', { local: { 'skm.animal': 'certi' } });
  await load(old.page, url);
  assert((await old.page.inputValue('select.animal')) === 'certi', 'legacy seasonal choice not kept in Vánoční');
  await old.page.uncheck('input.season-switch');
  assert((await old.page.inputValue('select.animal')) === 'kuzlata', 'standard player does not fall back to the default');
  assert(errors.length === 0 && old.errors.length === 0, `page errors: ${errors.concat(old.errors).join(' | ')}`);
  await old.context.close();
  await context.close();
});

themeTest('theme switch: a theme change mid-game keeps the running characters and the player select stays filled; the theme row is first', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop', { local: { 'skm.color': 'w' } });
  await load(page, url);
  await page.evaluate(() => (document.querySelector('details.settings').open = true));
  assert((await page.evaluate(() => document.querySelector('.settings .controls label').className)).includes('season-setting'), 'the Vánoce switch is not the first setting');
  assert(await page.isChecked('input.season-switch'), 'the Vánoce switch did not start on');
  await page.click('.season-setting', { position: { x: 8, y: 8 } });
  assert(!(await page.isChecked('input.season-switch')), 'label tap did not toggle the switch');
  await page.check('input.season-switch');
  await page.click('.board-start');
  await page.waitForSelector('.board-start', { state: 'hidden' });
  await move(page, 'e2', 'e4');
  await page.waitForFunction(() => document.querySelectorAll('.move-list li > span.san').length >= 1);
  await page.evaluate(() => (document.querySelector('details.settings').open = true)); // starting a game folds the settings
  const before = await page.evaluate(() => [...document.documentElement.classList].filter((c) => /^skm-(white|black)-/.test(c)).join());
  await page.uncheck('input.season-switch');
  const after = await page.evaluate(() => [...document.documentElement.classList].filter((c) => /^skm-(white|black)-/.test(c)).join());
  assert(before === after, `running characters changed: ${before} -> ${after}`);
  assert((await page.inputValue('select.animal')) !== '', 'player select went blank mid-game');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

themeTest('theme switch: the campaign works in Vánoční (standard character plays, ordinary opponent)', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop', { local: { 'skm.animal': 'kocky' } });
  await load(page, url);
  assert((await page.isChecked('input.season-switch')), 'not in the Christmas theme');
  await page.click('.buttons .campaign');
  await page.waitForSelector('dialog.campaign-dialog[open] .campaign-play');
  await page.click('dialog.campaign-dialog[open] .campaign-play');
  await page.waitForSelector('.campaign-bar:not([hidden])');
  await page.waitForSelector('.board-start', { state: 'hidden' });
  const classes = await page.evaluate(() => [...document.documentElement.classList].filter((c) => /^skm-(white|black)-/.test(c)));
  assert(classes.length === 2 && classes.every((c) => !isSeasonal(c.replace(/^skm-(white|black)-/, ''))), `campaign characters are not ordinary: ${classes}`);
  assert(classes.some((c) => c.endsWith('-kocky')), `campaign does not play with the standard-theme character: ${classes}`);
  const opponent = await page.inputValue('select.opponent');
  assert(opponent !== 'random' && !isSeasonal(opponent), `campaign opponent is "${opponent}"`);
  assert(await page.locator('select.animal').isDisabled(), 'player picker not locked during the campaign');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('season: the theme switch and the Christmas characters appear inside the season only', async ({ browser, url }) => {
  const out = await newPage(browser, 'desktop', { date: '2026-10-15' });
  await load(out.page, url);
  assert(!(await visible(out.page, '.season-setting')), 'theme switch shown outside the season');
  assert(!(await htmlHas(out.page, 'skm-board-vanoce')), 'Christmas board outside the season');
  const inn = await newPage(browser, 'desktop', { date: '2026-12-15' });
  await load(inn.page, url);
  await inn.page.evaluate(() => (document.querySelector('details.settings').open = true));
  assert(await visible(inn.page, '.season-setting'), 'theme switch hidden inside the season');
  assert((await inn.page.isChecked('input.season-switch')), 'default theme inside the season is not Vánoční');
  assert(out.errors.length === 0 && inn.errors.length === 0, `page errors: ${out.errors.concat(inn.errors).join(' | ')}`);
  await out.context.close();
  await inn.context.close();
});

const MASOPUST_IDS = ['koblizci', 'medvedi', 'kominici', 'kobyly', 'sasci'];

test('season Masopust (?datum= override): its switch, characters, violet board and note; Christmas stays out', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop', { date: '2026-10-15', local: { 'skm.color': 'w' } });
  await load(page, `${url}?datum=2027-02-05`);
  await page.evaluate(() => (document.querySelector('details.settings').open = true));
  assert((await page.textContent('.season-test-strip')).includes('TESTOVACÍ DATUM 2027-02-05'), 'test-date strip missing');
  assert(await visible(page, '.season-setting'), 'Masopust switch hidden');
  assert((await page.textContent('.season-setting')).includes('Masopust'), 'switch is not named Masopust');
  assert(await page.isChecked('input.season-switch'), 'Masopust theme not on by default');
  assert(await htmlHas(page, 'skm-board-masopust'), 'no Masopust board');
  assert(!(await htmlHas(page, 'skm-board-vanoce')), 'Christmas board in Masopust');
  assert((await page.textContent('.season-note')).includes('Masopustní průvod'), 'Masopust note missing');
  const players = (await optionValues(page, 'select.animal')).filter((v) => v !== 'random');
  assert(players.length === 5 && players.every((id) => MASOPUST_IDS.includes(id)), `Masopust player picker: ${players}`);
  const opponents = (await optionValues(page, 'select.opponent')).filter((v) => v !== 'random');
  assert(opponents.length === 5 && opponents.every((id) => MASOPUST_IDS.includes(id)), `Masopust opponent picker: ${opponents}`);
  // The override sticks to the tab: a plain reload stays in Masopust.
  await load(page, url);
  assert(await htmlHas(page, 'skm-board-masopust'), 'override lost on reload');
  // Standard theme: ordinary characters, normal board, note hidden.
  await page.evaluate(() => (document.querySelector('details.settings').open = true));
  await page.uncheck('input.season-switch');
  assert(!(await htmlHas(page, 'skm-board-masopust')), 'Masopust board in the standard theme');
  assert(!(await visible(page, '.season-note')), 'note shown in the standard theme');
  assert((await optionValues(page, 'select.animal')).every((v) => !MASOPUST_IDS.includes(v)), 'standard picker has Masopust characters');
  assert((await storageOf(page, 'skm.season.masopust')) === null, 'a test-date choice reached the real storage');
  assert((await page.evaluate(() => sessionStorage.getItem('skm.test:skm.season.masopust'))) === 'off', 'test-date choice not kept in the tab');
  // Clearing the override returns to the real (out-of-season) date.
  await load(page, `${url}?datum=&sezona=`);
  assert(!(await visible(page, '.season-setting')), 'switch still shown after clearing the override');
  assert((await page.locator('.season-test-strip').count()) === 0, 'strip still shown after clearing');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('season Masopust: the real date opens it without an override; ?sezona= forces it, ?datum= out of season hides Christmas', async ({ browser, url }) => {
  const real = await newPage(browser, 'desktop', { date: '2027-02-05' });
  await load(real.page, url);
  assert(await htmlHas(real.page, 'skm-board-masopust'), 'Masopust not open on 5 Feb 2027');
  assert((await real.page.locator('.season-test-strip').count()) === 0, 'test strip without an override');
  const forced = await newPage(browser, 'desktop', { date: '2026-07-01' });
  await load(forced.page, `${url}?sezona=masopust`);
  assert(await htmlHas(forced.page, 'skm-board-masopust'), '?sezona=masopust did not open Masopust');
  assert((await forced.page.textContent('.season-test-strip')).includes('TESTOVACÍ SEZÓNA masopust'), 'season strip missing');
  const off = await newPage(browser, 'desktop', { date: '2026-12-15' });
  await load(off.page, `${url}?datum=2027-03-15`);
  assert(!(await visible(off.page, '.season-setting')), 'Christmas switch shown on a test date out of season');
  const errs = real.errors.concat(forced.errors, off.errors);
  assert(errs.length === 0, `page errors: ${errs.join(' | ')}`);
  for (const p of [real, forced, off]) await p.context.close();
});

test('season Masopust: opens on 26 Jan and is gone on 10 Feb 2027, on the real date and on ?datum=', async ({ browser, url }) => {
  const days = [['2027-01-25', false], ['2027-01-26', true], ['2027-02-09', true], ['2027-02-10', false]];
  for (const [day, open] of days) {
    const real = await newPage(browser, 'mobile', { date: day });
    await load(real.page, url);
    const tested = await newPage(browser, 'mobile', { date: '2026-12-27' });
    await load(tested.page, `${url}?datum=${day}`);
    for (const [how, p] of [['real date', real], ['?datum=', tested]]) {
      assert((await htmlHas(p.page, 'skm-board-masopust')) === open, `${day} (${how}): Masopust board should be ${open ? 'on' : 'off'}`);
      assert(!(await htmlHas(p.page, 'skm-board-vanoce')), `${day} (${how}): Christmas board`);
      const players = await optionValues(p.page, 'select.animal');
      assert(MASOPUST_IDS.every((id) => players.includes(id) === open), `${day} (${how}): characters offered: ${players}`);
      assert(p.errors.length === 0, `${day} (${how}): page errors: ${p.errors.join(' | ')}`);
      await p.context.close();
    }
  }
});

test('season test date: a game played on it stays in the tab; the real game in progress is neither offered nor replaced', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop');
  await load(page, url);
  await playOpening(page);
  const real = await storageOf(page, 'skm.savedGame');
  assert(real !== null, 'no real game saved');
  const everything = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));
  const savedGames = () => page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('skm');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const count = open.result.transaction('games').objectStore('games').count();
      count.onsuccess = () => { open.result.close(); resolve(count.result); };
    };
  }));
  const before = await everything();
  const gamesBefore = await savedGames();
  await load(page, `${url}?datum=2027-02-05`);
  await page.waitForTimeout(500);
  assert((await page.locator('.resume-dialog[open]').count()) === 0, 'the real game was offered on a test date');
  await playOpening(page);
  assert((await storageOf(page, 'skm.savedGame')) === real, 'a test-date game replaced the real one');
  assert((await page.evaluate(() => sessionStorage.getItem('skm.test:skm.savedGame'))) !== null, 'the test-date game is not kept in the tab');
  // Other settings, and a finished (resigned) game, stay out of the stored data too.
  await page.evaluate(() => (document.querySelector('details.settings').open = true));
  await page.selectOption('select.sound-setting', { index: 1 });
  await page.selectOption('select.difficulty', '2');
  await page.click('.resign');
  const yes = page.locator('.confirm-bar .confirm-yes');
  if (await yes.isVisible()) await yes.click();
  await page.waitForTimeout(500);
  assert((await everything()) === before, `a test date wrote to localStorage: ${before} -> ${await everything()}`);
  assert((await savedGames()) === gamesBefore, 'a test-date game reached the saved games');
  await load(page, `${url}?datum=&sezona=`);
  await page.waitForSelector('.resume-dialog[open]', { timeout: 10000 });
  await page.click('.resume-yes');
  await page.waitForFunction((n) => document.querySelectorAll('.move-list li > span.san').length === n, JSON.parse(real).sans.length);
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('resume: a Masopust game saved on the last day resumes after the season with ordinary characters', async ({ browser, url }) => {
  const saved = { v: 1, savedAt: new Date('2027-02-09T18:00:00').getTime(), sans: ['e4', 'e5'], humanColor: 'w', twoPlayer: false, level: 1, undosLeft: null, plies: [null, null], opponent: 'sasci', player: 'koblizci' };
  const { page, context, errors } = await newPage(browser, 'mobile', { date: '2027-02-10', local: { 'skm.savedGame': JSON.stringify(saved) } });
  await load(page, url);
  await page.waitForSelector('.resume-dialog[open]', { timeout: 10000 });
  await page.click('.resume-yes');
  await page.waitForFunction(() => document.querySelectorAll('.move-list li > span.san').length === 2);
  const classes = await page.evaluate(() => [...document.documentElement.classList].filter((c) => /^skm-(white|black)-/.test(c)));
  assert(classes.length === 2 && classes.every((c) => !MASOPUST_IDS.includes(c.replace(/^skm-(white|black)-/, ''))), `characters after the season: ${classes}`);
  assert(!(await htmlHas(page, 'skm-board-masopust')), 'Masopust board after the season');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('resume: an ordinary game saved on 25 Jan keeps its characters when Masopust opens the next day', async ({ browser, url }) => {
  const saved = { v: 1, savedAt: new Date('2027-01-25T18:00:00').getTime(), sans: ['e4', 'e5'], humanColor: 'w', twoPlayer: false, level: 1, undosLeft: null, plies: [null, null], opponent: 'had', player: 'kocky' };
  const { page, context, errors } = await newPage(browser, 'mobile', { date: '2027-01-26', local: { 'skm.savedGame': JSON.stringify(saved), 'skm.animal': 'kocky' } });
  await load(page, url);
  await page.waitForSelector('.resume-dialog[open]', { timeout: 10000 });
  await page.click('.resume-yes');
  await page.waitForFunction(() => document.querySelectorAll('.move-list li > span.san').length === 2);
  assert((await htmlHas(page, 'skm-white-kocky')) && (await htmlHas(page, 'skm-black-had')), `characters changed: ${await page.evaluate(() => document.documentElement.className)}`);
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('season turn: a page left open overnight reloads into the new day, but never during a game', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'mobile', { date: '2027-02-09' });
  await load(page, url);
  assert(await htmlHas(page, 'skm-board-masopust'), 'Masopust not open on 9 Feb');
  const comeBack = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await playOpening(page);
  await context.clock.setFixedTime(new Date('2027-02-10T08:00:00'));
  await comeBack();
  await page.waitForTimeout(800);
  assert((await plies(page)) >= 2 && (await htmlHas(page, 'skm-board-masopust')), 'a running game was thrown away at the season turn');
  await context.close();
  const idle = await newPage(browser, 'mobile', { date: '2027-02-09' });
  await load(idle.page, url);
  await idle.context.clock.setFixedTime(new Date('2027-02-10T08:00:00'));
  await Promise.all([idle.page.waitForEvent('load', { timeout: 10000 }), idle.page.evaluate(() => void setTimeout(() => document.dispatchEvent(new Event('visibilitychange')), 50))]);
  await idle.page.waitForFunction(() => document.querySelector('select.animal option') !== null);
  await idle.page.waitForTimeout(300);
  assert(!(await htmlHas(idle.page, 'skm-board-masopust')), 'still Masopust after the reload on 10 Feb');
  assert(errors.length === 0 && idle.errors.length === 0, `page errors: ${errors.concat(idle.errors).join(' | ')}`);
  await idle.context.close();
});

test('seasons: Christmas reads the first switch keys; each season keeps its own pick; the owl greets in the seasonal theme', async ({ browser, url }) => {
  // Stored by the previous (Christmas-only) version: off/on and the picks live under the old keys.
  const old = await newPage(browser, 'desktop', { date: '2026-12-15', local: { 'skm.animal.xmas': 'andele', 'skm.opponent.xmas': 'certi' } });
  await load(old.page, url);
  assert((await old.page.inputValue('select.animal')) === 'andele', 'skm.animal.xmas not read in Christmas');
  assert((await old.page.inputValue('select.opponent')) === 'certi', 'skm.opponent.xmas not read in Christmas');
  // A Masopust pick (stored for real by the dev site / a real window) never overwrites the Christmas one.
  const both = await newPage(browser, 'desktop', { date: '2026-12-15', local: { 'skm.animal.season.vanoce': 'kapri', 'skm.animal.season.masopust': 'sasci' } });
  await load(both.page, url);
  assert((await both.page.inputValue('select.animal')) === 'kapri', 'Christmas pick lost next to a Masopust pick');
  // The owl greeting is line 2 of the piece-drop announcement in the seasonal theme.
  const greet = await newPage(browser, 'desktop', { date: '2026-10-15' });
  await load(greet.page, `${url}?sezona=masopust`);
  await greet.page.click('.board-start');
  await greet.page.waitForSelector('.announce:not([hidden])', { timeout: 5000 });
  const text = await greet.page.textContent('.announce');
  assert(/průvod|koblihu|maškar/i.test(text), `no Masopust greeting in the announcement: ${text}`);
  const errs = old.errors.concat(both.errors, greet.errors);
  assert(errs.length === 0, `page errors: ${errs.join(' | ')}`);
  for (const p of [old, both, greet]) await p.context.close();
});

const clips = JSON.parse(readFileSync(new URL('../src/lessons/audio-manifest.json', import.meta.url), 'utf8')).entries;

test('read-aloud: the pawns\' pass is read; the step text that comes back is not read again', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop', { local: { 'skm.sounds': 'on', 'skm.speak': 'on' } });
  // No clip ever arrives, and a failed load is not cached: every reading asks for the .ogg again.
  await page.route('https://videa.zvirecisachy.cz/lesson-audio/**', (route) => route.abort());
  // Counted in the page, where speak() calls fetch at once: no waiting for a request to reach the test.
  const readings = (text) => page.evaluate((file) => window.__asked.filter((u) => u.endsWith(file)).length, `/${clips[text]}.ogg`);
  // While a clip is loading, another reading of it shares the load and asks for nothing.
  const loaded = () => page.waitForFunction(() => window.__loading === 0);
  const pass = 'Soupeř nemůže táhnout. Hraješ znovu ty.';
  const task = 'Seber dámou všech pět pěšců. Nestoupej šikmo před pěšce, vzal by ti dámu.';

  await load(page, url);
  await page.evaluate(() => {
    const fetch = window.fetch.bind(window);
    window.__asked = [];
    window.__loading = 0;
    window.fetch = (input, init) => {
      const answer = fetch(input, init);
      if (String(input).includes('/lesson-audio/')) {
        window.__asked.push(String(input));
        window.__loading++;
        const done = () => window.__loading--;
        answer.then(done, done);
      }
      return answer;
    };
  });
  // The opponent's 550 ms turn lasts until the test ends it: on a busy PC it could be over before the test looked.
  await holdReplies(page);
  // The opponent picks its first move from now on (the runner keeps the generator it starts with).
  await page.evaluate(() => (Math.random = () => 0));
  await startLesson(page, 'Kolik figury stojí');
  const next = () => page.click('.lesson-next');
  const choose = (label) => page.click(`.lesson-choice:text-is("${label}")`);
  await next();
  await next();
  await choose('Věž');
  await next();
  await next();
  await choose('Ne');
  await next();
  await move(page, 'e3', 'd5');
  await next();
  await next();
  await page.waitForFunction((file) => window.__asked.some((u) => u.endsWith(file)), `/${clips[task]}.ogg`)
    .catch(() => assert(false, 'the task was never read'));
  const step = async (from, to) => {
    await move(page, from, to);
    // The board reports the move a tick later.
    await page.waitForFunction(() => document.querySelector('.lesson-counter').textContent.includes('soupeř táhne'));
    await page.evaluate(() => window.__reply());
    assert(!(await page.textContent('.lesson-counter')).includes('soupeř táhne'), `the opponent did not answer ${from}-${to}`);
  };
  for (const uci of ['d1d7', 'd7e7', 'e7c7', 'c7b6', 'b6e6', 'e6a2']) await step(uci.slice(0, 2), uci.slice(2));
  assert((await page.textContent('.lesson-feedback')) === pass, `no pass: "${await page.textContent('.lesson-feedback')}"`);
  assert((await readings(pass)) === 1, `the pass was read ${await readings(pass)} times`);
  await loaded();
  await page.click('.lesson-speak');
  assert((await readings(pass)) === 2, '🔊 does not read the pass');

  const before = await readings(task);
  await step('a2', 'c2'); // the message is gone, the task's text is what the button reads again
  assert((await page.textContent('.lesson-feedback')) === '', 'the pass message stayed');
  assert((await readings(task)) === before, 'the task was read again by itself');
  await loaded();
  await page.click('.lesson-speak');
  assert((await readings(task)) === before + 1, '🔊 does not read the task');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

/** The squares of the black pieces on the board, as chessground places them. */
const blackPieces = (page) => page.evaluate(() => [...document.querySelectorAll('cg-board piece.black:not(.fading):not(.ghost)')].map((p) => p.style.transform).sort().join(';'));
/**
 * Waits until the board shows its current position. Chessground draws a change in the next frame, not at
 * once, when an animation is still running, and on a busy PC that frame can come later than the next
 * command of the test: reading the pieces without this can return the previous step's position.
 * Drawn = every piece stands on a square and nothing has moved for 100 ms of frames (an animation
 * takes 200 ms and its first frames move by less than a pixel).
 */
const boardDrawn = async (page) => {
  await page.evaluate(() => (window.__board = { places: null, since: 0 }));
  await page.waitForFunction(() => {
    const size = document.querySelector('cg-board').clientWidth / 8;
    const all = [...document.querySelectorAll('cg-board piece:not(.fading):not(.ghost)')].map((p) => p.style.transform);
    const places = all.join(';');
    if (places !== window.__board.places) {
      window.__board = { places, since: performance.now() };
      return false;
    }
    const onSquare = (t) => t.match(/-?[\d.]+(?=px)/g).every((n) => Math.abs(n / size - Math.round(n / size)) < 0.01);
    return performance.now() - window.__board.since > 100 && all.every(onSquare);
  }, null, { polling: 'raf' });
};
/** Chessground reports a click to the app in a 1 ms timer; a timer set now with a longer delay runs after all of those. */
const clicksHandled = (page) => page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 20)));
/** The opponent's pause in a mini-game (MINI_REPLY_MS in src/ui/lesson-panel.ts). */
const MINI_REPLY_MS = 550;
/**
 * Holds the opponent's reply until `__reply()`: "while the opponent thinks" then lasts as long as the test
 * needs, however slow the PC is. A cancelled reply is dropped; `__held()` counts the waiting ones.
 */
const holdReplies = (page) => page.evaluate((ms) => {
  const held = new Map();
  const set = window.setTimeout.bind(window);
  const clear = window.clearTimeout.bind(window);
  window.setTimeout = (fn, delay, ...args) => {
    if (delay !== ms) return set(fn, delay, ...args);
    const id = set(() => {}, 0); // a real id, unique on the page
    held.set(id, () => fn(...args));
    return id;
  };
  window.clearTimeout = (id) => {
    held.delete(id);
    clear(id);
  };
  window.__held = () => held.size;
  window.__reply = () => {
    const due = [...held.values()];
    held.clear();
    for (const fn of due) fn();
  };
}, MINI_REPLY_MS);

test('mini-game: a tap on the board while the opponent thinks does not lose its reply', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop');
  await load(page, url);
  await holdReplies(page);
  const toMiniGame = async () => {
    await startLesson(page, 'Minihra: Pěšcová válka');
    for (let i = 0; i < 3; i++) await page.click('.lesson-next');
  };
  const thinking = () => page.evaluate(() => document.querySelector('.lesson-counter').textContent.includes('soupeř táhne'));
  const held = () => page.evaluate(() => window.__held());
  const moveAndWaitForThinking = async (from, to) => {
    await move(page, from, to);
    await page.waitForFunction(() => document.querySelector('.lesson-counter').textContent.includes('soupeř táhne'));
    await clicksHandled(page);
    assert((await held()) === 1, `${await held()} replies are waiting after a move`);
  };
  /** Lets every waiting reply through and returns the black pieces once they are drawn. */
  const afterReplies = async () => {
    await page.evaluate(() => window.__reply());
    await boardDrawn(page);
    return blackPieces(page);
  };
  /** How many black pieces left their square between `before` and `now`. */
  const moved = (before, now) => before.split(';').filter((t) => !now.split(';').includes(t)).length;

  await toMiniGame();
  await boardDrawn(page);
  const start = await blackPieces(page);
  assert(start.split(';').length === 3, `the mini-game starts with ${start.split(';').length} black pawns`);
  await moveAndWaitForThinking('b2', 'b3');
  await clickSquare(page, 'h5'); // an empty square
  await clickSquare(page, 'c2'); // an own pawn
  await clickSquare(page, 'd7'); // a black pawn
  await clicksHandled(page);
  assert(await thinking(), 'a tap ended the opponent\'s turn');
  assert(await page.locator('.lesson-next').isDisabled(), 'Dál is on while the opponent thinks');
  assert((await held()) === 1, `${await held()} replies are waiting after the taps`);
  let now = await afterReplies();
  assert(!(await thinking()), 'the opponent never answered');
  assert(moved(start, now) === 1, `the opponent moved ${moved(start, now)} pieces`);
  assert((await held()) === 0, 'a second reply is waiting');

  // Zkusit znovu drops the pending reply; the next move gets exactly one.
  await page.click('.lesson-retry');
  await moveAndWaitForThinking('b2', 'b3');
  await page.click('.lesson-retry');
  await clicksHandled(page);
  assert((await held()) === 0, 'Zkusit znovu left a reply waiting');
  now = await afterReplies();
  assert(moved(start, now) === 0 && !(await thinking()), 'a reply arrived after Zkusit znovu');
  await moveAndWaitForThinking('b2', 'b3');
  now = await afterReplies();
  assert(moved(start, now) === 1, `after Zkusit znovu the opponent moved ${moved(start, now)} pieces`);

  // Leaving the step, the lesson or for another lesson: nothing moves afterwards.
  const stays = async (leave, label) => {
    if (await visible(page, '.lesson-retry')) await page.click('.lesson-retry'); // start the game afresh
    await moveAndWaitForThinking('b2', 'b3');
    await leave();
    await boardDrawn(page);
    assert((await held()) === 0, `${label} left a reply waiting`);
    const shown = await blackPieces(page);
    assert((await afterReplies()) === shown, `a reply arrived after ${label}`);
  };
  await stays(() => page.click('.lesson-prev'), 'Krok zpět');
  await page.click('.lesson-next');
  await stays(async () => {
    await page.click('.lesson-map');
    await page.click('dialog.course-map[open] .course-start[aria-label="Začít: Útok a obrana"]');
    await lessonShown(page, 'Útok a obrana');
  }, 'starting another lesson');
  await toMiniGame();
  await stays(async () => {
    await page.click('.lesson-leave');
    await page.waitForFunction(() => document.querySelectorAll('cg-board piece.black').length === 16); // the new game is on the board
  }, 'Konec lekcí');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

// ---- The read-aloud clip list is a file of its own (audio-manifest.json) ---------------------

const LIST_ROUTE = '**/audio-manifest.json*';

/** A quiet 0.37 s WAV: its length tells a played read-aloud clip apart from the sound effects. */
const CLIP_SECONDS = 0.37;
function clipWav() {
  const rate = 8000;
  const samples = Math.round(rate * CLIP_SECONDS);
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples * 2, 40);
  return buf;
}

/** A page that counts the read-aloud clips actually started; `listRoute` answers each list request. */
async function voicePage(browser, url, listRoute, local = { 'skm.sounds': 'on', 'skm.speak': 'off' }) {
  const opened = await newPage(browser, 'desktop', { local });
  const { page } = opened;
  await page.addInitScript((seconds) => {
    window.__clipsStarted = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (Math.abs((this.buffer?.duration ?? 0) - seconds) < 0.01) window.__clipsStarted++;
      return start.apply(this, args);
    };
  }, CLIP_SECONDS);
  const clipRequests = [];
  await page.route('https://videa.zvirecisachy.cz/lesson-audio/**', (route) => {
    clipRequests.push(route.request().url());
    return route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, body: clipWav() });
  });
  const listRequests = [];
  await page.route(LIST_ROUTE, (route) => {
    listRequests.push(route.request().url());
    return listRoute(route);
  });
  await load(page, url);
  return { ...opened, clipRequests, listRequests };
}

const clipsStarted = (page) => page.evaluate(() => window.__clipsStarted);

/** A list request that stays unanswered until `release()`: a slow mobile connection. */
function heldList() {
  let release;
  const released = new Promise((resolve) => (release = resolve));
  return { release, route: (route) => released.then(() => route.continue()) };
}

test('read-aloud list: not part of the script, not fetched with Zvuky off', async ({ browser, url }) => {
  const dist = new URL('../dist/', import.meta.url);
  const scripts = readdirSync(new URL('assets/', dist)).filter((f) => f.endsWith('.js')).map((f) => readFileSync(new URL(`assets/${f}`, dist), 'utf8'));
  const inScript = Object.values(clips).filter((hash) => scripts.some((js) => js.includes(hash)));
  assert(inScript.length === 0, `${inScript.length} clip hashes are in the scripts`);
  const shipped = JSON.parse(readFileSync(new URL('audio-manifest.json', dist), 'utf8')).entries;
  assert(JSON.stringify(shipped) === JSON.stringify(clips), 'dist/audio-manifest.json differs from src/lessons/audio-manifest.json');

  const { page, context, errors, listRequests } = await voicePage(browser, url, (route) => route.continue(), { 'skm.sounds': 'off' });
  await page.waitForTimeout(2000);
  await startLesson(page, 'Věž');
  await page.waitForTimeout(300);
  assert(listRequests.length === 0, 'the list was fetched although Zvuky is off');
  assert(await page.locator('.lesson-speak').isHidden(), 'a 🔊 button with Zvuky off');
  await context.close();
  const on = await voicePage(browser, url, (route) => route.continue());
  await on.page.waitForTimeout(2500);
  assert(on.listRequests.length === 1 && /\/audio-manifest\.json\?v=[0-9a-f]{12}$/.test(on.listRequests[0]), `quiet load after the page: ${on.listRequests}`);
  assert(errors.concat(on.errors).length === 0, `page errors: ${errors.concat(on.errors).join(' | ')}`);
  await on.context.close();
});

test('read-aloud list: on a slow network the button is there at once and the first press plays when the list arrives', async ({ browser, url }) => {
  const held = heldList();
  const { page, context, errors, clipRequests, listRequests } = await voicePage(browser, url, held.route);
  await startLesson(page, 'Věž');
  await page.waitForSelector('.lesson-speak:not([hidden])', { timeout: 2000 });
  const box = () => page.evaluate(() => JSON.stringify(['.lesson-text', '.lesson-speak', '.lesson-bubble'].map((s) => document.querySelector(s).getBoundingClientRect())));
  const before = await box();
  await page.click('.lesson-speak');
  await page.waitForTimeout(700);
  assert(clipRequests.length === 0 && (await clipsStarted(page)) === 0, 'something was read without the list');
  held.release();
  await page.waitForFunction(() => window.__clipsStarted === 1, null, { timeout: 10000 });
  const text = await page.textContent('.lesson-text');
  assert(clips[text] !== undefined && clipRequests.length === 1 && clipRequests[0].endsWith(`/${clips[text]}.ogg`), `wrong clip: ${clipRequests} for "${text}"`);
  assert(listRequests.length === 1, `the list was requested ${listRequests.length} times`);
  assert((await box()) === before, 'the layout moved when the list arrived');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('read-aloud list: a press is forgotten when the step changes before the list arrives', async ({ browser, url }) => {
  const held = heldList();
  const { page, context, errors, clipRequests } = await voicePage(browser, url, held.route);
  await startLesson(page, 'Věž');
  await page.click('.lesson-speak');
  await page.click('.lesson-next');
  held.release();
  await page.waitForTimeout(1000);
  assert(clipRequests.length === 0 && (await clipsStarted(page)) === 0, 'the previous step was read');
  await page.click('.lesson-speak');
  await page.waitForFunction(() => window.__clipsStarted === 1, null, { timeout: 10000 });
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('read-aloud list: a text without a clip keeps the button\'s place, invisible', async ({ browser, url }) => {
  let release;
  const released = new Promise((resolve) => (release = resolve));
  const { page, context, errors } = await voicePage(browser, url, (route) => released.then(() => route.fulfill({ json: { voice: 'x', entries: {} } })));
  await startLesson(page, 'Věž');
  await page.waitForSelector('.lesson-speak:not([hidden])');
  const width = () => page.evaluate(() => document.querySelector('.lesson-text').getBoundingClientRect().width);
  const before = await width();
  release();
  await page.waitForSelector('.lesson-speak.is-silent', { state: 'attached' });
  assert(!(await page.locator('.lesson-speak').isVisible()) && (await width()) === before, 'the text moved or the button is still visible');
  await page.click('.lesson-next');
  await page.waitForSelector('.lesson-speak', { state: 'hidden' });
  assert((await page.locator('.lesson-speak').getAttribute('hidden')) !== null, 'the next step still keeps a place for the button');
  await page.click('.lesson-leave');
  await startLesson(page, 'Věž');
  assert((await page.locator('.lesson-speak').getAttribute('hidden')) !== null, 'a restarted lesson still keeps a place for the button');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('read-aloud list: a failed download leaves the lesson running and the next press gets it', async ({ browser, url }) => {
  let down = true;
  let missing = null; // a text the list that finally arrives has no clip for
  const entries = () => Object.fromEntries(Object.entries(clips).filter(([text]) => text !== missing));
  const { page, context, errors, clipRequests, listRequests } = await voicePage(browser, url, (route) => (down ? route.abort() : route.fulfill({ json: { voice: 'x', entries: entries() } })));
  await startLesson(page, 'Věž');
  await page.waitForSelector('.lesson-speak:not([hidden])');
  await page.click('.lesson-speak');
  await page.click('.lesson-next');
  assert(/^Krok 2 /.test(await page.textContent('.lesson-step')), 'the lesson did not go on');
  await page.click('.lesson-speak');
  await page.waitForTimeout(500);
  assert(listRequests.length >= 2 && clipRequests.length === 0, `requests: list ${listRequests.length}, clips ${clipRequests.length}`);
  down = false;
  missing = await page.textContent('.lesson-text');
  assert(clips[missing] !== undefined, `no clip to leave out for "${missing}"`);
  await page.click('.lesson-speak');
  // The list is here now and has nothing for this text: the button must not stay lit and silent.
  await page.waitForSelector('.lesson-speak.is-silent', { state: 'attached', timeout: 5000 });
  assert(clipRequests.length === 0, `clips ${clipRequests}`);
  await page.click('.lesson-next');
  await page.click('.lesson-speak');
  await page.waitForFunction(() => window.__clipsStarted === 1, null, { timeout: 10000 });
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('read-aloud list: an HTML page instead of the list is dropped from the cache and the next press gets it', async ({ browser, url }) => {
  let bad = true;
  const html = { status: 200, contentType: 'text/html', body: '<!doctype html><title>Wi-Fi login</title>' };
  const { page, context, errors, listRequests } = await voicePage(browser, url, (route) => (bad ? route.fulfill(html) : route.continue()));
  await page.waitForTimeout(2000); // the quiet load has had the HTML too
  await startLesson(page, 'Věž');
  await page.click('.lesson-speak');
  await page.waitForTimeout(500);
  // What a worker could have stored, next to an entry that must stay.
  const listUrl = listRequests[0];
  await page.evaluate(async (u) => {
    const cache = await caches.open('skm-cache-test');
    await cache.put(u, new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }));
    await cache.put('/keep', new Response('keep'));
  }, listUrl);
  await page.click('.lesson-speak');
  await page.waitForTimeout(500);
  const left = await page.evaluate(async () => (await (await caches.open('skm-cache-test')).keys()).map((r) => new URL(r.url).pathname));
  assert(left.join() === '/keep', `left in the cache: ${left}`);
  assert((await clipsStarted(page)) === 0, 'something was read without the list');
  bad = false;
  await page.click('.lesson-speak');
  await page.waitForFunction(() => window.__clipsStarted === 1, null, { timeout: 10000 });
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

// --- „Zkus to lépe“ (own mistakes in the review) -------------------------------------------

const BETTER_LOCAL = { 'skm.intro': 'off', 'skm.sounds': 'off', 'skm.pieceDrop': 'off' };
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const MATE_FEN = '6k1/5ppp/8/8/8/8/8/RR4K1 w - - 0 1';

/** A saved game as an older version wrote it: no level, mode, evals or solved positions. */
const oldGame = (extra = {}) => ({ id: 'better-1', playedAt: Date.now(), startFen: START_FEN, sans: ['e4', 'e5', 'Qh5', 'Nc6', 'Qxe5+', 'Nxe5'], result: '0-1', humanColor: 'w', white: 'kůzlata', black: 'hadi', plies: [null, null, null, null, null, null], source: 'app', ...extra });

/** An analysed game with one marked mistake (1.Kf1 instead of a mate in one). */
const mateGame = (extra = {}) => oldGame({ startFen: MATE_FEN, sans: ['Kf1'], result: '*', startEvalCp: 9999, startBestSan: 'Ra8#', plies: [{ glyph: '??', betterSan: 'Ra8#', evalCp: 0, bestSan: null }], ...extra });

/** Puts `record` among the saved games and opens it in the review. */
async function openSaved(page, url, record) {
  await page.goto(`${url}soukromi.html`);
  await page.evaluate(
    (r) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('skm', 2);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('userSets', { keyPath: 'id' });
          req.result.createObjectStore('games', { keyPath: 'id' }).createIndex('playedAt', 'playedAt');
        };
        req.onsuccess = () => {
          const tx = req.result.transaction('games', 'readwrite');
          tx.objectStore('games').put(r);
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      }),
    record,
  );
  await load(page, url);
  await reopen(page);
}

async function reopen(page) {
  await page.click('.buttons .games');
  await page.click('.games-dialog .games-list .games-open');
  await page.waitForSelector('.better-open:not([hidden])');
}

const savedRecord = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('skm', 2);
        req.onsuccess = () => {
          const get = req.result.transaction('games').objectStore('games').get('better-1');
          get.onsuccess = () => {
            req.result.close();
            resolve(get.result);
          };
        };
      }),
  );

const betterMessage = (page) => page.textContent('.better-msg');
const waitMessage = (page, part) => page.waitForFunction((p) => document.querySelector('.better-msg')?.textContent.includes(p), part, { timeout: 60000 });
const arrows = (page) => page.locator('.board svg.cg-shapes line').count();
const circles = (page) => page.locator('.board svg.cg-shapes circle').count();
/** Chessground draws shapes in the next animation frame, so the message can be there a moment earlier. */
const shapeDrawn = (page, tag) => page.waitForFunction((t) => document.querySelectorAll(`.board svg.cg-shapes ${t}`).length === 1, tag, { timeout: 2000 });

/** `UI_SHOTS=<folder>`: a picture of the state, once the pieces and the bubble have settled. */
const betterShot = (page) => async (name) => {
  if (!process.env.UI_SHOTS) return;
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${process.env.UI_SHOTS}/${name}.png` });
};

/** The board brought into view, then a move by two taps. */
async function tapMove(page, from, to) {
  await page.evaluate(() => document.querySelector('.stage').scrollIntoView({ block: 'start', behavior: 'instant' }));
  await clickSquare(page, from);
  await clickSquare(page, to);
}

test('Zkus to lépe, phone 390: an old saved game, analysis, two misses, hint, solution, solve, remembered', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'phone390', { local: BETTER_LOCAL });
  const shot = betterShot(page);
  await openSaved(page, url, oldGame());
  await page.evaluate(() => document.querySelector('.better-open').scrollIntoView({ block: 'center', behavior: 'instant' }));
  await shot('01-review-button');
  await page.click('.better-open');
  await waitMessage(page, 'Najdi lepší');
  assert((await betterMessage(page)).includes('Dxe5+'), `the worst mistake is not first: ${await betterMessage(page)}`);
  assert((await arrows(page)) === 0 && (await circles(page)) === 0, 'the best move is shown during the search');
  assert(!(await visible(page, '.review-controls')) && !(await visible(page, '.analyse')), 'review controls still shown');
  await shot('02-position');
  await tapMove(page, 'h5', 'h7'); // loses the queen too
  await waitMessage(page, 'Tohle ještě ne');
  assert(!(await visible(page, '.better-hint')), 'hint offered after one miss');
  await tapMove(page, 'h5', 'e5'); // the mistake from the game
  await waitMessage(page, 'Chceš nápovědu');
  await shot('03-two-misses');
  await page.click('.better-hint');
  await waitMessage(page, 'v kroužku');
  await shapeDrawn(page, 'circle').catch(() => undefined);
  assert((await circles(page)) === 1 && (await arrows(page)) === 0, 'the hint is not one circle');
  await shot('04-hint');
  await page.click('.better-solution');
  await waitMessage(page, 'zelená šipka');
  await shapeDrawn(page, 'line').catch(() => undefined);
  assert((await arrows(page)) === 1, 'no arrow with the solution');
  await shot('05-solution');
  assert((await savedRecord(page)).betterSolved === undefined, 'a shown solution counts as solved');
  await page.click('.better-next');
  await page.click('.better-close');
  await page.waitForSelector('.review-controls:not([hidden])');
  // Again: solve it with the engine's own move, as the analysis stored it.
  const record = await savedRecord(page);
  assert(record.plies[3].bestSan, 'the analysis was not saved');
  const chess = new Chess();
  for (const san of record.sans.slice(0, 4)) chess.move(san);
  const best = chess.move(record.plies[3].bestSan);
  await page.click('.better-open');
  await waitMessage(page, 'Dxe5+');
  await tapMove(page, best.from, best.to);
  await waitMessage(page, 'Výborně');
  await shot('06-solved');
  assert((await savedRecord(page)).betterSolved?.includes(4), 'the solved position is not remembered');
  await page.click('.better-next');
  await shot('07-after-solved');
  await load(page, url); // reload: still remembered
  await reopen(page);
  await page.click('.better-open');
  await page.waitForSelector('.better-msg');
  assert(!(await betterMessage(page)).includes('Dxe5+'), `the solved position is offered again: ${await betterMessage(page)}`);
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('Zkus to lépe: a worse move is refused, another equally good one accepted; summary and again', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'phone390', { local: BETTER_LOCAL });
  const shot = betterShot(page);
  await openSaved(page, url, mateGame());
  await page.click('.better-open');
  await waitMessage(page, 'Najdi lepší');
  await tapMove(page, 'a1', 'a7'); // wins, but the mate was there
  await waitMessage(page, 'Tohle ještě ne');
  await tapMove(page, 'b1', 'b8'); // the other mate
  await waitMessage(page, 'stejně dobrý');
  await shot('08-equally-good');
  await page.click('.better-next');
  await waitMessage(page, 'Vyřešené pozice: 1 z 1');
  await shot('09-summary');
  await page.click('.better-close');
  await page.click('.better-open');
  await waitMessage(page, 'už máš vyřešené');
  await shot('10-all-solved');
  await page.click('.better-all');
  await waitMessage(page, 'Najdi lepší');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

for (const [name, record, part] of [
  ['no-mistakes', oldGame({ startEvalCp: 0, plies: [0, 1, 2, 3, 4, 5].map(() => ({ glyph: null, betterSan: null, evalCp: 0, bestSan: null })) }), 'žádnou chybu'],
  ['two-players', oldGame({ mode: 'two' }), 'dva hráči'],
  ['unknown-colour', oldGame({ humanColor: null, source: 'pgn' }), 'které figurky byly tvoje'],
]) {
  test(`Zkus to lépe: ${name} says so`, async ({ browser, url }) => {
    const { page, context, errors } = await newPage(browser, 'phone390', { local: BETTER_LOCAL });
    await openSaved(page, url, record);
    await page.click('.better-open');
    await waitMessage(page, part);
    await betterShot(page)(`11-${name}`);
    await page.click('.better-close');
    await page.waitForSelector('.review-controls:not([hidden])');
    assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
    await context.close();
  });
}

test('Zkus to lépe without an engine: says so and accepts nothing', async ({ browser, url }) => {
  const { page, context } = await newPage(browser, 'phone390', { local: BETTER_LOCAL });
  await context.route(ENGINE_WASM, (route) => route.fulfill({ status: 404, body: '' }));
  await openSaved(page, url, mateGame());
  await page.click('.better-open');
  await waitMessage(page, 'žádný neuznám');
  await tapMove(page, 'a1', 'a8'); // even the right move
  await page.waitForTimeout(500);
  assert((await betterMessage(page)).includes('žádný neuznám'), 'the message changed');
  assert((await savedRecord(page)).betterSolved === undefined, 'a move was accepted without an engine');
  assert(!/dva hráči/.test(await statusText(page)), `status offers two players: ${await statusText(page)}`);
  await betterShot(page)('12-no-engine');
  await context.close();
});

/** Names the sound effects the app starts (`window.__sounds`). */
const recordSounds = (context) =>
  context.addInitScript(() => {
    window.__sounds = [];
    const fetch = window.fetch;
    window.fetch = async (...args) => {
      const res = await fetch(...args);
      const name = /sounds\/([\w-]+)\./.exec(String(args[0]?.url ?? args[0]))?.[1];
      if (name) {
        const read = res.arrayBuffer.bind(res);
        res.arrayBuffer = async () => Object.assign(await read(), { soundName: name });
      }
      return res;
    };
    const decode = BaseAudioContext.prototype.decodeAudioData;
    BaseAudioContext.prototype.decodeAudioData = async function (data) {
      const name = data.soundName;
      return Object.assign(await decode.call(this, data), { soundName: name });
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.__sounds.push(this.buffer?.soundName);
      return start.apply(this, args);
    };
  });

const campaignOf = async (page) => JSON.parse((await storageOf(page, 'skm.campaign')) ?? '{"defeated":[],"losses":{}}');
const lossCount = async (page) => Object.values((await campaignOf(page)).losses).reduce((a, b) => a + b, 0);

async function startCampaignGame(page) {
  await page.click('.buttons .campaign');
  await page.click('dialog.campaign-dialog[open] .campaign-play');
  await page.waitForSelector('.campaign-bar:not([hidden])');
  await page.waitForSelector('.board-start', { state: 'hidden' });
}

/** `Zkus to lépe` until the analysis it starts has finished. */
async function analyseByBetter(page) {
  await page.click('.better-open');
  await page.waitForFunction(() => {
    const text = document.querySelector('.better-msg')?.textContent ?? '';
    return text !== '' && !text.startsWith('Nejdřív');
  }, null, { timeout: 60000 });
}

test('Zkus to lépe after a campaign loss: the loss is not counted (or heard) again', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop', { local: { ...BETTER_LOCAL, 'skm.sounds': 'on', 'skm.color': 'w' } });
  await recordSounds(context);
  await load(page, url);
  await startCampaignGame(page);
  await move(page, 'e2', 'e4');
  await page.waitForFunction(() => document.querySelectorAll('.move-list li > span.san').length >= 2, null, { timeout: 30000 });
  await page.click('.buttons .resign');
  await page.click('.buttons .resign');
  await page.waitForFunction(() => window.__sounds.includes('loss'));
  assert((await lossCount(page)) === 1, `losses after the game: ${await lossCount(page)}`);
  await page.click('.buttons .review');
  await page.evaluate(() => (window.__sounds.length = 0));
  await analyseByBetter(page);
  await page.waitForTimeout(500);
  assert((await lossCount(page)) === 1, `losses after the analysis: ${await lossCount(page)}`);
  const heard = await page.evaluate(() => window.__sounds);
  assert(!heard.includes('loss') && !heard.includes('win'), `sounds after the analysis: ${heard}`);
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('Zkus to lépe on an old win during a campaign: nobody is defeated', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'desktop', { local: { ...BETTER_LOCAL, 'skm.color': 'w' } });
  const won = oldGame({ sans: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'], plies: Array(7).fill(null), result: '1-0' });
  await openSaved(page, url, won);
  await load(page, url);
  await startCampaignGame(page);
  await reopen(page);
  await analyseByBetter(page);
  await page.waitForTimeout(500);
  assert((await savedRecord(page)).startEvalCp !== undefined, 'the analysis was not saved');
  const campaign = await campaignOf(page);
  assert(campaign.defeated.length === 0, `defeated: ${campaign.defeated}`);
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('Zkus to lépe on an old game with „dva hráči“ switched on: no mode is written, it opens again', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'phone390', { local: { ...BETTER_LOCAL, 'skm.color': 'two' } });
  await openSaved(page, url, oldGame());
  await page.click('.better-open');
  await waitMessage(page, 'Najdi lepší');
  assert((await savedRecord(page)).mode === undefined, `mode written: ${(await savedRecord(page)).mode}`);
  await page.click('.better-close');
  await reopen(page);
  await page.click('.better-open');
  await waitMessage(page, 'Najdi lepší');
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

/** The status, the message and every button are on screen where the app left the page. */
async function assertPanelInView(page, label) {
  const read = () =>
    page.evaluate(() => {
      const parts = [...document.querySelectorAll('.status, .better-msg, .better-panel button')].map((e) => e.getBoundingClientRect());
      return { top: Math.min(...parts.map((r) => r.top)), bottom: Math.max(...parts.map((r) => r.bottom)), board: document.querySelector('.board').getBoundingClientRect().top, vh: window.innerHeight, scrollY: window.scrollY };
    });
  await page
    .waitForFunction(() => {
      const parts = [...document.querySelectorAll('.better-msg, .better-panel button, .board')].map((e) => e.getBoundingClientRect());
      return parts.every((r) => r.top >= -1 && r.bottom <= window.innerHeight + 1);
    }, null, { timeout: 5000 })
    .catch(() => undefined);
  const r = await read();
  assert(r.top >= -1 && r.board >= -1 && r.bottom <= r.vh + 1, `${label}: not all on screen ${JSON.stringify(r)}`);
}

for (const viewport of ['phoneSE', 'phone390']) {
  test(`Zkus to lépe, ${viewport}: message and buttons visible without scrolling`, async ({ browser, url }) => {
    const run = async (record, steps, { noEngine = false } = {}) => {
      const { page, context, errors } = await newPage(browser, viewport, { local: BETTER_LOCAL });
      if (noEngine) await context.route(ENGINE_WASM, (route) => route.fulfill({ status: 404, body: '' }));
      await openSaved(page, url, record);
      // The child has scrolled down to the button.
      await page.evaluate(() => document.querySelector('.better-open').scrollIntoView({ block: 'end', behavior: 'instant' }));
      await page.click('.better-open');
      await steps(page, async (name) => {
        await assertPanelInView(page, `${viewport} ${name}`);
        await betterShot(page)(`${viewport}-${name}`);
      });
      if (!noEngine) assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
      await context.close();
    };
    // Taps without any scrolling of the test's own: the board has moved, they still have to land.
    const tap = async (page, from, to) => {
      await clickSquare(page, from);
      await clickSquare(page, to);
    };
    await run(oldGame({ mode: 'two' }), async (page, check) => {
      await waitMessage(page, 'dva hráči');
      await check('two-players');
    });
    await run(mateGame(), async (page, check) => {
      await waitMessage(page, 'žádný neuznám');
      await check('no-engine');
    }, { noEngine: true });
    await run(mateGame(), async (page, check) => {
      await waitMessage(page, 'Najdi lepší');
      await check('try');
      await tap(page, 'a1', 'a7');
      await waitMessage(page, 'Tohle ještě ne');
      await tap(page, 'a1', 'a6');
      await waitMessage(page, 'Chceš nápovědu');
      await check('two-misses');
      await page.click('.better-hint');
      await waitMessage(page, 'v kroužku');
      await tap(page, 'a1', 'a5');
      await waitMessage(page, 'nebo ti ukážu');
      await check('hint-miss');
      await page.click('.better-solution');
      await waitMessage(page, 'zelená šipka');
      await check('solution');
      await page.click('.better-next');
      await waitMessage(page, 'Hotovo');
      await check('summary');
    });
    await run(mateGame(), async (page, check) => {
      await waitMessage(page, 'Najdi lepší');
      await check('try'); // and lets the app's scroll finish before the taps
      await tap(page, 'b1', 'b8');
      await waitMessage(page, 'stejně dobrý');
      await check('equally-good');
    });
  });
}

// Entering and leaving the mode moves the board on a phone. A scroll would make chessground measure it
// again and hide a stale position, so these two tests click the buttons from the page and never scroll.
const press = (page, selector) => page.evaluate((s) => document.querySelector(s).click(), selector);
const notScrolled = async (page, label) => {
  const y = await page.evaluate(() => window.scrollY);
  assert(y === 0, `${label}: the page is scrolled (${y})`);
};

test('Zkus to lépe, then Nová hra: taps land on their squares', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'phone390', { local: { ...BETTER_LOCAL, 'skm.color': 'w' } });
  await openSaved(page, url, mateGame());
  await page.evaluate(() => window.scrollTo(0, 0));
  await press(page, '.better-open');
  await waitMessage(page, 'Najdi lepší');
  await page.waitForTimeout(300);
  await clickSquare(page, 'd4'); // chessground measures the board where the mode put it
  await press(page, '.buttons .new-game');
  await page.waitForSelector('.board-start:not([hidden])');
  await press(page, '.board-start');
  await page.waitForSelector('.board-start', { state: 'hidden' });
  await page.waitForTimeout(500);
  await notScrolled(page, 'new game');
  await move(page, 'e2', 'e4');
  await page.waitForFunction(() => document.querySelector('.move-list li > span.san')?.dataset.san === 'e4', null, { timeout: 5000 });
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

test('Zkus to lépe after a tap on the reviewed board: the right move lands', async ({ browser, url }) => {
  const { page, context, errors } = await newPage(browser, 'phone390', { local: BETTER_LOCAL });
  // Not analysed yet: a review without the eval bar, whose going away would resize the board.
  await openSaved(page, url, oldGame());
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  await clickSquare(page, 'd4'); // measured in the review
  await press(page, '.better-open');
  await waitMessage(page, 'Najdi lepší');
  await page.waitForTimeout(500);
  await notScrolled(page, 'in the mode');
  const record = await savedRecord(page);
  const chess = new Chess();
  for (const san of record.sans.slice(0, 4)) chess.move(san);
  const best = chess.move(record.plies[3].bestSan);
  await clickSquare(page, best.from);
  await clickSquare(page, best.to);
  await page.waitForFunction(() => document.querySelector('.better-msg')?.textContent.includes('Výborně'), null, { timeout: 5000 });
  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
});

const devsite = process.argv.includes('--devsite');
const only = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (devsite) tests.splice(0, tests.length, ...themeTests);
// `--shard=2/3` runs every third test starting with the second: independent processes over one built dist/.
const shardArg = process.argv.find((a) => a.startsWith('--shard='));
const shard = shardArg ? /^--shard=([1-9]\d*)\/([1-9]\d*)$/.exec(shardArg) : null;
if (shardArg && (!shard || Number(shard[1]) > Number(shard[2]))) {
  console.error(`UI smoke: bad ${shardArg} (want --shard=<i>/<n>)`);
  process.exit(1);
}
const selected = tests.filter((t) => !only || t.name.includes(only)).filter((_, i) => !shard || i % Number(shard[2]) === Number(shard[1]) - 1);
if (selected.length === 0) {
  console.error(`UI smoke: no test matches "${only}"`);
  process.exit(1);
}
const server = await startPreview(devsite ? 'dist-devsite' : 'dist');
const browser = await launchBrowser();
let failed = 0;
try {
  for (const t of selected) {
    const started = Date.now();
    try {
      await t.fn({ browser, url: server.url });
      console.log(`  ✓ ${t.name} (${Date.now() - started} ms)`);
    } catch (err) {
      failed++;
      console.log(`  ✗ ${t.name}\n      ${err instanceof Error ? err.message : err}`);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(failed === 0 ? `\nUI smoke: all ${selected.length}${selected.length < tests.length ? ` selected (of ${tests.length})` : ''} passed` : `\nUI smoke: ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
