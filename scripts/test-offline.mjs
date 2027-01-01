/**
 * Offline test (2026-12-19): the built app (`vite preview` of dist/, run `npm run build:pages`
 * or `npm run build` first) with its real service worker, in the installed Edge via
 * playwright-core. Needs no internet: every request to the R2 read-aloud host is answered
 * from an in-memory fixture (a tiny WAV, decodable whatever the file extension says), every
 * other external request is aborted.
 *
 *   1. fresh context (empty storage), boot online, wait for the worker to control the page;
 *   2. ⚙ Nastavení → "Stáhnout čtení nahlas pro offline" → wait for "✓ Staženo";
 *   3. go offline (context.setOffline), reload: the app boots from the cache, the status line
 *      still says "staženo", a game against the engine gets an answer (wasm from cache);
 *   4. a lesson opens, 🔊 Přečíst fetches its clip from the worker (no network), a Range
 *      request for a cached clip is answered 206 (+ suffix range, 416);
 *   5. lesson progress ("Tohle umím") survives another offline reload;
 *   6. an update from an older version with everything downloaded fetches no clip again, and a
 *      page left over from before still gets a clip list, online and offline.
 *      OLD_DIST=<folder> uses a real older build; by default the old one is today's build with
 *      a worker that does not precache the clip list.
 *
 *   node scripts/test-offline.mjs            (npm run test:offline)
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPreview, launchBrowser, VIEWPORTS } from './ui-harness.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AUDIO_PREFIX = 'https://videa.zvirecisachy.cz/lesson-audio/';
const manifest = JSON.parse(readFileSync(join(ROOT, 'src/lessons/audio-manifest.json'), 'utf-8'));
const CLIP_COUNT = new Set(Object.values(manifest.entries)).size;

/** The clip list URL the built worker precaches. */
const LIST_URL = /audio-manifest\.json\?v=[0-9a-f]{12}/.exec(readFileSync(join(ROOT, 'dist/sw.js'), 'utf-8'))?.[0];

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

/** 0.1 s of a quiet 440 Hz tone, 8 kHz mono 16-bit PCM WAV. */
function wavFixture() {
  const rate = 8000;
  const samples = rate / 10;
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 3000), 44 + i * 2);
  return buf;
}
const WAV = wavFixture();

async function clickSquare(page, square) {
  const box = await page.locator('.board').boundingBox();
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const size = box.width / 8;
  await page.mouse.click(box.x + (file + 0.5) * size, box.y + (7 - rank + 0.5) * size);
}

async function waitForBoot(page) {
  await page.waitForFunction(() => document.querySelectorAll('select.side option').length > 0 && document.querySelector('select.animal option') !== null, null, { timeout: 30000 });
  await page.waitForTimeout(300);
}

const step = (name) => console.log(`  · ${name}`);

/** Every URL in the audio cache(s), sorted. */
const audioKeys = (page) =>
  page.evaluate(async () => {
    const urls = [];
    for (const name of (await caches.keys()).filter((n) => n.startsWith('skm-audio-'))) {
      for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
    }
    return urls.sort();
  });

const downloaded = (page) => page.waitForFunction(() => /✓ Staženo/.test(document.querySelector('.offline-status')?.textContent ?? ''), null, { timeout: 300000 });

async function updateFromOlderVersion() {
  step(`update from ${process.env.OLD_DIST ? 'OLD_DIST' : 'an older version'}: no clip is downloaded again`);
  const dir = mkdtempSync(join(tmpdir(), 'skm-update-'));
  let site;
  let context;
  try {
    cpSync(process.env.OLD_DIST ?? join(ROOT, 'dist'), dir, { recursive: true });
    if (!process.env.OLD_DIST) {
      const sw = readFileSync(join(dir, 'sw.js'), 'utf-8');
      const old = sw.replace(`,"/${LIST_URL}"`, '').replace(/const CACHE_VERSION = '[0-9a-f]+'/, "const CACHE_VERSION = '000000000000'");
      assert(!old.includes(LIST_URL) && old.includes("'000000000000'"), 'could not make the old worker');
      writeFileSync(join(dir, 'sw.js'), old);
    }
    site = await startPreview(dir);
    context = await browser.newContext({ ...VIEWPORTS.mobile, locale: 'cs-CZ', serviceWorkers: 'allow' });
    await context.addInitScript(() => sessionStorage.setItem('skm.introShown', '1'));
    let clipHits = 0;
    await context.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.startsWith(new URL(site.url).origin)) return route.continue();
      if (!url.startsWith(AUDIO_PREFIX)) return route.abort();
      clipHits++;
      return route.fulfill({ status: 200, headers: { 'content-type': 'audio/ogg', 'access-control-allow-origin': '*' }, body: WAV });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    await page.goto(site.url);
    await waitForBoot(page);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 60000 });
    await page.click('.offline-download:not([disabled])', { timeout: 30000 });
    await downloaded(page);
    const before = await audioKeys(page);
    assert(before.length === CLIP_COUNT, `old version stored ${before.length} clips`);
    const oldShells = await page.evaluate(async () => (await caches.keys()).filter((n) => n.startsWith('skm-cache-')));
    const hitsBefore = clipHits;

    // Deploy today's build over the old one and take the update the way a player does.
    rmSync(dir, { recursive: true, force: true });
    cpSync(join(ROOT, 'dist'), dir, { recursive: true });
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await page.waitForSelector('.skm-update-banner button', { timeout: 120000 });
    await Promise.all([page.waitForEvent('load'), page.click('.skm-update-banner button')]);
    await waitForBoot(page);
    await downloaded(page);
    const shells = await page.evaluate(async () => (await caches.keys()).filter((n) => n.startsWith('skm-cache-')));
    assert(shells.length === 1 && !oldShells.includes(shells[0]), `shell caches after the update: ${shells} (before ${oldShells})`);
    assert(await page.evaluate(async (url) => (await caches.match(url)) !== undefined, `/${LIST_URL}`), 'the new worker did not precache the list');
    assert(JSON.stringify(await audioKeys(page)) === JSON.stringify(before), 'the stored clips changed over the update');
    assert(clipHits === hitsBefore, `${clipHits - hitsBefore} clip request(s) during the update`);

    // A page opened before a later deploy still asks for its own ?v=.
    const staleList = () => page.evaluate(async () => Object.keys((await (await fetch('/audio-manifest.json?v=000000000000')).json()).entries).length);
    assert((await staleList()) > 1000, 'no list for an old ?v= online');
    await context.setOffline(true);
    await page.evaluate(async () => {
      for (const name of await caches.keys()) await (await caches.open(name)).delete('/audio-manifest.json?v=000000000000', { ignoreVary: true });
    });
    assert((await staleList()) > 1000, 'no list for an old ?v= offline');

    // The worker stores only JSON for the list, and answers a server error with the list it has.
    await context.setOffline(false);
    let answer = { status: 200, contentType: 'text/html', body: '<!doctype html>' };
    await context.route((url) => url.pathname === '/audio-manifest.json', (route) => route.fulfill(answer));
    const ask = (v) =>
      page.evaluate(async (u) => {
        const res = await fetch(u);
        const body = await res.text();
        await new Promise((resolve) => setTimeout(resolve, 300)); // the worker stores after answering
        return { status: res.status, length: body.length, stored: (await caches.match(u, { ignoreVary: true })) !== undefined };
      }, `/audio-manifest.json?v=${v}`);
    const html = await ask('111111111111');
    assert(html.status === 200 && !html.stored, `an HTML answer for the list: ${JSON.stringify(html)}`);
    answer = { status: 200, contentType: 'application/json', body: '{"entries":{}}' };
    const json = await ask('111111111111');
    assert(json.length === 14 && json.stored, `a JSON answer after it: ${JSON.stringify(json)}`);
    answer = { status: 503, contentType: 'text/html', body: 'down' };
    const down = await ask('222222222222');
    assert(down.status === 200 && down.length >= 14, `a 503 for the list: ${JSON.stringify(down)}`);
    assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  } finally {
    await context?.close();
    await site?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const server = await startPreview();
const browser = await launchBrowser();
const origin = new URL(server.url).origin;
let failed = false;
const diagnostics = [];
try {
  const context = await browser.newContext({ ...VIEWPORTS.mobile, locale: 'cs-CZ', serviceWorkers: 'allow' });
  await context.addInitScript(() => {
    try {
      sessionStorage.setItem('skm.introShown', '1');
      if (!localStorage.getItem('skm.sounds')) localStorage.setItem('skm.sounds', 'on');
    } catch {
      // storage blocked
    }
  });

  // Network: our own preview server passes through; R2 clips come from the fixture; anything
  // else external is aborted (the test must never touch the internet). context.route also
  // sees the service worker's own requests (Chromium).
  let audioHits = 0;
  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.startsWith(origin)) return route.continue();
    if (url.startsWith(AUDIO_PREFIX)) {
      audioHits++;
      const type = url.endsWith('.ogg') ? 'audio/ogg' : 'audio/mp4';
      return route.fulfill({
        status: 200,
        headers: { 'content-type': type, 'access-control-allow-origin': '*', vary: 'Origin', 'cache-control': 'public, max-age=31536000, immutable', 'accept-ranges': 'bytes' },
        body: WAV,
      });
    }
    return route.abort();
  });

  const page = await context.newPage();
  if (process.env.DEBUG_SW) {
    context.on('request', (r) => /wasm|stockfish/.test(r.url()) && diagnostics.push(`req ${r.method()} ${r.url()} ${r.serviceWorker() ? 'SW' : ''}`));
    context.on('requestfailed', (r) => /wasm|stockfish/.test(r.url()) && diagnostics.push(`FAIL ${r.method()} ${r.url()} ${r.failure()?.errorText}`));
    page.on('worker', (w) => diagnostics.push(`worker ${w.url()}`));
  }
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  // For the failure report only: what the page said and which requests failed.
  page.on('console', (msg) => diagnostics.push(`console.${msg.type()}: ${msg.text()}`));
  page.on('requestfailed', (req) => diagnostics.push(`failed: ${req.url()} ${req.failure()?.errorText ?? ''}`));
  const audioResponses = [];
  page.on('response', (res) => {
    if (res.url().startsWith(AUDIO_PREFIX)) audioResponses.push({ url: res.url(), status: res.status(), fromSW: res.fromServiceWorker() });
  });

  step('online boot, service worker takes control');
  await page.goto(server.url);
  await waitForBoot(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 60000 });

  step('install warmed the character library and the season table');
  const warmed = await page.evaluate(async () => {
    const cache = await caches.open('skm-runtime');
    const paths = ['/piece-sets/sets.json', '/piece-sets/seasons.json', '/piece-sets/animals/animals.json'];
    return Promise.all(paths.map(async (p) => [p, (await cache.match(p)) !== undefined]));
  });
  assert(warmed.every(([, ok]) => ok), `not cached at install: ${JSON.stringify(warmed)}`);
  assert(await page.evaluate(async (url) => (await caches.match(url)) !== undefined, `/${LIST_URL}`), `${LIST_URL} not precached`);

  step(`offline download (${CLIP_COUNT} clips + pieces + engine)`);
  await page.waitForSelector('.offline-row:not([hidden]) .offline-download:not([disabled])', { timeout: 30000 });
  const label = (await page.textContent('.offline-download')) ?? '';
  assert(/^Stáhnout čtení nahlas pro offline \(asi \d+ MB\)$/.test(label), `unexpected button label "${label}"`);
  await page.click('.offline-download');
  await page.waitForFunction(() => /✓ Staženo/.test(document.querySelector('.offline-status')?.textContent ?? ''), null, { timeout: 300000 });
  const cacheState = await page.evaluate(async () => {
    const names = await caches.keys();
    const count = async (prefix) => {
      const name = names.find((n) => n.startsWith(prefix));
      return name ? (await (await caches.open(name)).keys()).map((r) => r.url) : [];
    };
    const audio = await count('skm-audio-');
    const runtime = await count('skm-runtime');
    const engine = await count('skm-engine-');
    return { names, audio: audio.length, audioFormats: [...new Set(audio.map((u) => u.split('.').pop()))], runtime: runtime.length, engine };
  });
  // Chromium decodes the .ogg probe first, so exactly one format: every clip once, plus nothing else.
  assert(cacheState.audio === CLIP_COUNT, `audio cache has ${cacheState.audio} entries, expected ${CLIP_COUNT}`);
  assert(cacheState.audioFormats.length === 1, `audio cache mixes formats: ${cacheState.audioFormats}`);
  assert(cacheState.runtime > 250, `runtime cache has only ${cacheState.runtime} entries (piece sets missing?)`);
  assert(cacheState.engine.some((u) => u.endsWith('.wasm')), 'engine .wasm not cached');
  assert(cacheState.names.filter((n) => n.startsWith('skm-audio-')).length === 1, `more than one audio cache: ${cacheState.names}`);
  const format = cacheState.audioFormats[0];

  step('offline reload: app boots from the cache');
  if (process.env.UNROUTE) await context.unrouteAll();
  await context.setOffline(true);
  const hitsBeforeOffline = audioHits;
  await page.reload();
  await waitForBoot(page);
  await page.waitForFunction(() => /✓ Staženo/.test(document.querySelector('.offline-status')?.textContent ?? ''), null, { timeout: 30000 });

  step('offline game: the engine answers (wasm from the cache)');
  await page.selectOption('select.side', 'w'); // the default may be "náhodně": play white
  await page.click('.board-start');
  await page.waitForSelector('.board-start', { state: 'hidden' });
  await clickSquare(page, 'e2');
  await clickSquare(page, 'e4');
  await page.waitForFunction(() => document.querySelectorAll('.move-list li > span.san').length >= 2, null, { timeout: 60000 });

  step('offline lesson: opens, 🔊 Přečíst plays a cached clip');
  await page.click('.buttons .lessons');
  await page.waitForSelector('dialog.course-map[open] .course-start');
  const lessonsBefore = await page.evaluate(() => localStorage.getItem('skm.lessons'));
  await page.click('dialog.course-map[open] .course-start');
  // Mid-game, starting a lesson asks first (U1 F4).
  await page.waitForSelector('.lesson-panel:not([hidden]), .confirm-bar .confirm-yes');
  if (await page.locator('.confirm-bar .confirm-yes').isVisible()) await page.click('.confirm-bar .confirm-yes');
  await page.waitForSelector('.lesson-panel:not([hidden])');
  await page.waitForSelector('.lesson-speak:not([hidden])', { timeout: 10000 });
  const responsesBefore = audioResponses.length;
  await page.click('.lesson-speak');
  for (let i = 0; i < 50 && audioResponses.length === responsesBefore; i++) await page.waitForTimeout(100);
  const played = audioResponses.slice(responsesBefore);
  assert(played.length > 0, 'no read-aloud request after 🔊 Přečíst');
  assert(played.every((r) => r.status === 200 && r.fromSW), `read-aloud not served by the worker: ${JSON.stringify(played)}`);
  assert(played.every((r) => r.url.endsWith(`.${format}`)), `clip requested in another format than downloaded: ${JSON.stringify(played)}`);

  step('offline Range requests: 206 / suffix 206 / 416');
  const ranges = await page.evaluate(async (url) => {
    const probe = async (range) => {
      const res = await fetch(url, { headers: { Range: range } });
      const body = await res.arrayBuffer();
      return { status: res.status, length: body.byteLength, contentRange: res.headers.get('content-range') };
    };
    const full = await fetch(url);
    return { full: { status: full.status, length: (await full.arrayBuffer()).byteLength }, first: await probe('bytes=0-9'), suffix: await probe('bytes=-4'), open: await probe('bytes=40-'), bad: await probe('bytes=999999-') };
  }, played[0].url);
  const size = WAV.length;
  assert(ranges.full.status === 200 && ranges.full.length === size, `full clip: ${JSON.stringify(ranges.full)}`);
  assert(ranges.first.status === 206 && ranges.first.length === 10 && ranges.first.contentRange === `bytes 0-9/${size}`, `bytes=0-9: ${JSON.stringify(ranges.first)}`);
  assert(ranges.suffix.status === 206 && ranges.suffix.length === 4 && ranges.suffix.contentRange === `bytes ${size - 4}-${size - 1}/${size}`, `bytes=-4: ${JSON.stringify(ranges.suffix)}`);
  assert(ranges.open.status === 206 && ranges.open.length === size - 40, `bytes=40-: ${JSON.stringify(ranges.open)}`);
  assert(ranges.bad.status === 416, `bytes=999999-: ${JSON.stringify(ranges.bad)}`);
  assert(audioHits === hitsBeforeOffline, `${audioHits - hitsBeforeOffline} R2 request(s) reached the network while offline`);

  step('offline progress: "Tohle umím" is saved and survives another offline reload');
  await page.click('.lesson-know');
  await page.waitForFunction((before) => localStorage.getItem('skm.lessons') !== before, lessonsBefore, { timeout: 10000 });
  const lessonsAfter = await page.evaluate(() => localStorage.getItem('skm.lessons'));
  await page.reload();
  await waitForBoot(page);
  assert((await page.evaluate(() => localStorage.getItem('skm.lessons'))) === lessonsAfter, 'lesson progress lost after the offline reload');
  await page.click('.buttons .lessons');
  await page.waitForSelector('dialog.course-map[open]');
  assert(pageErrors.length === 0, `page errors: ${pageErrors.join(' | ')}`);
  await context.close();
  await updateFromOlderVersion();
  console.log('\nOffline test: passed');
} catch (err) {
  failed = true;
  console.log(`\nOffline test: FAILED\n  ${err instanceof Error ? err.stack : err}`);
  if (process.env.DEBUG_SW) {
    try {
      const pg = browser.contexts()[0]?.pages()[0];
      console.log(await pg?.evaluate(async () => {
        const names = await caches.keys();
        const scripts = [...document.scripts].map((x) => x.src);
        const hits = await Promise.all(scripts.map(async (u) => [u, !!(await caches.match(u))]));
        const keys = (await (await caches.open(names.find((n) => n.startsWith('skm-cache-')))).keys()).map((r) => r.url);
        return JSON.stringify({ status: document.querySelector('.status')?.textContent, retry: !document.querySelector('.engine-retry')?.hidden, plies: document.querySelectorAll('.move-list li > span.san').length, controller: !!navigator.serviceWorker.controller, names, hits, keys, sides: document.querySelector('select.side')?.value }, null, 1);
      }));
    } catch (e) {
      console.log('debug failed', e);
    }
  }
  console.log(`\nLast page events:\n  ${diagnostics.slice(-60).join('\n  ')}`);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
