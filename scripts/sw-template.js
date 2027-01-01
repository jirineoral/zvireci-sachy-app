// Service worker for Zvireci sachy (backlog R12, step 1 - installable PWA; offline play
// including the read-aloud audio, 2026-12-19).
//
// This file is a TEMPLATE: `scripts/build-sw.mjs` fills in the __PLACEHOLDERS__ below after
// `vite build` and writes the result to `dist/sw.js`. The placeholders are what makes every
// deploy change this file's bytes, which is what makes the browser's own update check notice
// a new version (it byte-compares the previously installed sw.js against the one it
// (re)fetches on each navigation) - do not hand-edit dist/sw.js or point index.html at this
// template directly.
//
// Design (docs/security-review.md, 2026-09-28 and 2026-12-19):
//  - Own work, no library (no Workbox): a few simple strategies, easier to audit than a
//    framework.
//  - Four cache "generations", each with its own lifetime:
//      skm-cache-<CACHE_VERSION>   the app shell (precached). Versioned by the shell's
//                                  own content; `activate` deletes every other
//                                  `skm-cache-*`, so a deploy never leaves stale shell
//                                  files behind.
//      skm-engine-<ENGINE_VERSION> the Stockfish .wasm. Versioned by the engine files' own
//                                  content, so an ordinary deploy does NOT force a
//                                  re-download - only an engine upgrade does.
//      skm-runtime                 piece sets/lessons/puzzles/sounds/splash images. Not
//                                  versioned - it survives every deploy - and bounded by
//                                  construction (only these few finite directories are
//                                  ever written here), refreshed in the background by
//                                  stale-while-revalidate whenever a file does change.
//      skm-audio-<AUDIO_VERSION>   "sova čte nahlas" clips from R2 (cross-origin, CORS).
//                                  Versioned by the clip LIST (audio-manifest.json), never
//                                  by the build, so a deploy does not re-download ~30-50 MB.
//                                  Clip names are content hashes (immutable), so when the
//                                  list does change `activate` carries every clip still on
//                                  it over into the new cache and only then deletes the
//                                  old one. Only URLs on the list are ever stored here.
//  - Install precaches the shell (all-or-nothing) and then, non-fatally, "warms" the
//    runtime/engine caches with what a first visit loaded before this worker controlled
//    the page (WARM_URLS: engine .wasm, splash, owl, sounds, puzzles, default pieces), so
//    the app also boots and plays offline right after the very first visit.
//  - The offline pack (PACK_FILES + every audio clip in one format) is downloaded only on
//    request (src/offline.ts: the settings button, or automatically in the home-screen app)
//    - see the OFFLINE_* messages below. Resumable: it only fetches what is missing.
//  - HEAD requests are never intercepted - `src/engine.ts`'s wasm content-length
//    pre-check must see the real network response, never a cached or synthesised one.
//  - Cross-origin requests other than the R2 read-aloud clips (chess.com, Lichess, the
//    friend relay WebSocket, Cloudflare Web Analytics, the lesson videos) are never
//    intercepted. Nothing new is sent anywhere: the worker only ever fetches our own
//    origin and the same R2 clip URLs the app itself already requests.
//  - Only ever cache a usable answer: status 200 and either same-origin `basic` or (R2
//    clips only) `cors` - never opaque, never an error, never a 206 - and every
//    `cache.put` is guarded (quota errors etc. must not fail the fetch itself).
//  - Range requests for a cached clip (an <audio> element on iOS Safari always asks for
//    ranges) are answered with a proper 206 sliced from the cached body - a full 200 would
//    break media playback there. The app itself plays clips with fetch + decodeAudioData
//    (src/lessons/voice.ts) and sends no Range, but the worker must not depend on that.

const CACHE_VERSION = '__CACHE_VERSION__';
const CACHE_NAME = `skm-cache-${CACHE_VERSION}`;
const ENGINE_VERSION = '__ENGINE_VERSION__';
const ENGINE_CACHE_NAME = `skm-engine-${ENGINE_VERSION}`;
const RUNTIME_CACHE_NAME = 'skm-runtime';
const AUDIO_VERSION = '__AUDIO_VERSION__';
const AUDIO_CACHE_NAME = `skm-audio-${AUDIO_VERSION}`;
const PRECACHE_URLS = __PRECACHE_URLS__;
const WARM_URLS = __WARM_URLS__;
const PACK_FILES = __PACK_FILES__; // [path, bytes]
const AUDIO_BASE_URL = __AUDIO_BASE_URL__;
const AUDIO_FORMATS = __AUDIO_FORMATS__;
const AUDIO_HASHES = __AUDIO_HASHES__;
const AUDIO_BYTES_PER_CLIP = __AUDIO_BYTES_PER_CLIP__;

const AUDIO_HASH_SET = new Set(AUDIO_HASHES);
const AUDIO_ORIGIN = new URL(AUDIO_BASE_URL).origin;
const AUDIO_PATH = new URL(AUDIO_BASE_URL).pathname;
const RUNTIME_CACHE_PREFIXES = ['/piece-sets/', '/lessons/', '/puzzles/', '/sounds/', '/splash/'];
/**
 * Every lookup ignores `Vary`: our keys are plain URLs whose bytes never depend on request
 * headers, but servers do send `Vary: Origin` (R2; `vite preview`), and the request a
 * `<script type="module" crossorigin>` or a CORS fetch makes is not the request the entry was
 * stored under - honouring Vary there made cached files miss, i.e. fail offline.
 */
const MATCH = { ignoreVary: true };
/** How many files the offline download fetches at once. */
const DOWNLOAD_CONCURRENCY = 4;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      // Precache with `{ cache: 'reload' }` so this bypasses the HTTP cache (GitHub Pages
      // sends `max-age=600` on static assets) and always fetches the bytes this exact build
      // actually shipped. Deliberately no `.catch` here: if even one file fails, `install`
      // rejects and the browser keeps the previous worker (and its cache) fully in charge -
      // better than silently activating a shell with a hole in it.
      const requests = PRECACHE_URLS.map((url) => new Request(url, { cache: 'reload' }));
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(requests);
      // Non-fatal: a missing warm file just means it is cached on first use instead.
      await warmCaches();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      const staleAudio = names.filter((name) => name.startsWith('skm-audio-') && name !== AUDIO_CACHE_NAME);
      if (staleAudio.length > 0) await carryOverAudio(staleAudio);
      const stale = names.filter(
        (name) =>
          (name.startsWith('skm-cache-') && name !== CACHE_NAME) ||
          (name.startsWith('skm-engine-') && name !== ENGINE_CACHE_NAME) ||
          staleAudio.includes(name),
      );
      await Promise.all(stale.map((name) => caches.delete(name)));
      // skm-runtime is never listed above and so never deleted here - it outlives deploys.
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  // The waiting worker only takes over when the player clicks the update banner
  // (src/pwa.ts) - never mid-game on its own.
  if (data === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (!data || typeof data !== 'object' || !AUDIO_FORMATS.includes(data.format)) return;
  if (data.type === 'OFFLINE_STATUS') {
    event.waitUntil(reportStatus(data.format));
  } else if (data.type === 'OFFLINE_DOWNLOAD') {
    event.waitUntil(startDownload(data.format));
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Never intercept HEAD (or anything but GET): src/engine.ts's wasm pre-check needs the
  // real network response (status, content-type, content-length), not a cached or
  // synthesised one, and a POST/PUT is never something a cache should touch.
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // "Sova čte nahlas" clips on R2: cache-first, Range-aware. Only names on the current list.
  if (url.origin === AUDIO_ORIGIN && audioHashOf(url) !== null) {
    event.respondWith(audioResponse(event, request, url));
    return;
  }

  // Any other cross-origin request (chess.com, Lichess, the friend relay, Cloudflare
  // Analytics, lesson videos): pass straight through, untouched.
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(event, request, url));
    return;
  }

  // The Stockfish .wasm: several MB, kept in its own generation so an ordinary deploy
  // doesn't force refetching it (see the header comment) - cache-first once it exists.
  if (url.pathname.startsWith('/engine/') && url.pathname.endsWith('.wasm')) {
    event.respondWith(cacheFirst(event, request, ENGINE_CACHE_NAME));
    return;
  }

  if (RUNTIME_CACHE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    // Piece sets/lessons/puzzles/sounds/splash rarely change and are not content-hashed.
    // Stale-while-revalidate: answer from cache instantly when present (this is what
    // makes these playable offline once fetched once) while refreshing in the background.
    event.respondWith(staleWhileRevalidate(event, request, RUNTIME_CACHE_NAME));
    return;
  }

  // The read-aloud clip list (`?v=<content hash>`).
  if (url.pathname === '/audio-manifest.json') {
    event.respondWith(voiceList(event, request));
    return;
  }

  // Everything else same-origin (the precached app shell, the small Stockfish JS loader,
  // and any same-origin URL not covered above): cache-first, falling back to network.
  event.respondWith(cacheFirst(event, request, CACHE_NAME));
});

// ---- helpers ------------------------------------------------------------------------

/** The clip's hash when `url` is exactly `<AUDIO_BASE_URL><hash>.<format>` with a hash on the current list, else null. */
function audioHashOf(url) {
  if (url.origin !== AUDIO_ORIGIN || url.search !== '' || !url.pathname.startsWith(AUDIO_PATH)) return null;
  const match = /^([0-9a-f]{16})\.([a-z0-9]+)$/.exec(url.pathname.slice(AUDIO_PATH.length));
  if (!match || !AUDIO_FORMATS.includes(match[2]) || !AUDIO_HASH_SET.has(match[1])) return null;
  return match[1];
}

/** Same-origin `basic` 200, or (R2 clips only) a CORS 200 - never opaque, never an error or a 206. */
function cacheableResponse(response, allowCors = false) {
  if (!response || !response.ok || response.status !== 200) return false;
  return response.type === 'basic' || (allowCors && response.type === 'cors');
}

/** Written through `event.waitUntil` by every caller below: the fetch event's own promise
 *  (from `respondWith`) can resolve, and the browser may then tear the worker down, before
 *  a fire-and-forget `cache.put` finishes - `waitUntil` keeps the worker alive for it. */
async function putInCache(cacheName, request, response, allowCors = false) {
  if (!cacheableResponse(response, allowCors)) return false;
  try {
    const cache = await caches.open(cacheName);
    await cache.put(request, response);
    return true;
  } catch {
    // Quota exceeded, a response body already used, etc. - the fetch itself still
    // succeeded for the caller; losing this one cache entry is not worth failing it.
    return false;
  }
}

/** Navigations are keyed by pathname alone (no query string) so `?utm=...` etc. cannot
 *  spawn endless cache entries, and each real document (`/`, `/soukromi.html`) keeps its
 *  own entry instead of collapsing onto one. */
function navigationKey(url) {
  return new Request(new URL(url.pathname, self.location.origin).href);
}

async function networkFirstNavigation(event, request, url) {
  const key = navigationKey(url);
  try {
    const response = await fetch(request);
    event.waitUntil(putInCache(CACHE_NAME, key, response.clone()));
    return response;
  } catch {
    // Offline (or the network failed): the cached document, else the cached app shell -
    // any in-app path (`/`, `/index.html`, `/?…#hra=…`) boots the same single-page app.
    const cached =
      (await caches.match(key, MATCH)) ?? (await caches.match('/', MATCH)) ?? (await caches.match('/index.html', MATCH));
    return cached ?? Response.error();
  }
}

async function cacheFirst(event, request, cacheName) {
  const cached = await caches.match(request, MATCH);
  if (cached) return cached;
  const response = await fetch(request);
  event.waitUntil(putInCache(cacheName, request, response.clone()));
  return response;
}

/**
 * The clip list: cache-first like the rest of the shell, but only JSON is ever stored (a Wi-Fi
 * login page answers 200 too). A client left open over a deploy asks for the old `?v=`; when
 * that cannot be fetched (offline, a server error) it gets the list we have.
 */
async function voiceList(event, request) {
  const cached = await caches.match(request, MATCH);
  if (cached) return cached;
  const stored = () => caches.match(request, { ignoreVary: true, ignoreSearch: true });
  try {
    const response = await fetch(request);
    if (response.status >= 500) return (await stored()) ?? response;
    if (/^application\/json\b/i.test(response.headers.get('content-type') ?? '')) {
      event.waitUntil(putInCache(CACHE_NAME, request, response.clone()));
    }
    return response;
  } catch {
    return (await stored()) ?? Response.error();
  }
}

async function staleWhileRevalidate(event, request, cacheName) {
  const cache = await caches.open(cacheName);
  // Also look in the other caches: an older worker may have precached the same file.
  const cached = (await cache.match(request, MATCH)) ?? (await caches.match(request, MATCH));
  const network = fetch(request)
    .then((response) => {
      event.waitUntil(putInCache(cacheName, request, response.clone()));
      return response;
    })
    .catch(() => undefined);
  return cached ?? (await network) ?? Response.error();
}

/** A clip from R2: cache-first; on a miss, fetch the WHOLE file (CORS), keep it, then answer. */
async function audioResponse(event, request, url) {
  const key = url.href;
  const cache = await caches.open(AUDIO_CACHE_NAME);
  const cached = await cache.match(key, MATCH);
  if (cached) return rangeAware(request, cached);
  if (!request.headers.has('range')) {
    const response = await fetch(request);
    event.waitUntil(putInCache(AUDIO_CACHE_NAME, key, response.clone(), true));
    return response;
  }
  // A Range request on a miss: fetch the full clip (clips are ~25-45 kB) so it can be cached,
  // then answer the range from it. If that fails, let the original request go out as-is.
  try {
    const full = await fetch(key, { mode: 'cors', credentials: 'omit' });
    if (cacheableResponse(full, true)) {
      event.waitUntil(putInCache(AUDIO_CACHE_NAME, key, full.clone(), true));
      return rangeAware(request, full);
    }
  } catch {
    // fall through
  }
  return fetch(request);
}

/**
 * Answers a `Range: bytes=…` request from a full cached body with 206 Partial Content (or 416
 * when the range is outside the body). No Range, or a form we do not support (several ranges),
 * gets the full 200 - always allowed by HTTP, and media elements only ever ask for one range.
 */
async function rangeAware(request, response) {
  const header = request.headers.get('range');
  if (!header) return response;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '')) return response;
  const blob = await response.blob();
  const size = blob.size;
  const type = response.headers.get('content-type') || blob.type || 'application/octet-stream';
  let start;
  let end;
  if (match[1] === '') {
    // Suffix range: the last N bytes ("bytes=-0" is unsatisfiable).
    const suffix = Number(match[2]);
    start = suffix === 0 ? size : Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) {
    return new Response(null, { status: 416, statusText: 'Range Not Satisfiable', headers: { 'Content-Range': `bytes */${size}` } });
  }
  return new Response(blob.slice(start, end + 1, type), {
    status: 206,
    statusText: 'Partial Content',
    headers: {
      'Content-Type': type,
      'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Accept-Ranges': 'bytes',
    },
  });
}

/** Which cache a same-origin pack/warm path belongs in. */
function cacheNameFor(path) {
  return path.startsWith('/engine/') ? ENGINE_CACHE_NAME : RUNTIME_CACHE_NAME;
}

/** Every URL already in the given caches (one `keys()` per cache, not one `match` per file). */
async function cachedUrlSet(cacheNames) {
  const set = new Set();
  for (const name of cacheNames) {
    if (!(await caches.has(name))) continue;
    const cache = await caches.open(name);
    for (const request of await cache.keys()) set.add(request.url);
  }
  return set;
}

function absolute(path) {
  return new URL(path, self.location.origin).href;
}

async function warmCaches() {
  try {
    const have = await cachedUrlSet([CACHE_NAME, ENGINE_CACHE_NAME, RUNTIME_CACHE_NAME]);
    const missing = WARM_URLS.filter((path) => !have.has(absolute(path)));
    // `no-cache`: revalidate with the server (cheap 304 for what a first visit just loaded)
    // so a stale HTTP-cache copy - e.g. an old .wasm within GitHub Pages' max-age=600 after an
    // engine upgrade - is never stored under the new version's cache-first entry.
    await runPool(missing, DOWNLOAD_CONCURRENCY, async (path) => {
      try {
        await putInCache(cacheNameFor(path), absolute(path), await fetch(path, { cache: 'no-cache' }));
      } catch {
        // cached on first use instead
      }
    });
  } catch {
    // never fail install over the warm-up
  }
}

/** Copies every clip still on the current list from older `skm-audio-*` caches into the current one. */
async function carryOverAudio(oldNames) {
  try {
    const target = await caches.open(AUDIO_CACHE_NAME);
    const have = await cachedUrlSet([AUDIO_CACHE_NAME]);
    for (const name of oldNames) {
      const old = await caches.open(name);
      for (const request of await old.keys()) {
        if (have.has(request.url) || audioHashOf(new URL(request.url)) === null) continue;
        const response = await old.match(request, MATCH);
        if (!response) continue;
        try {
          await target.put(request.url, response);
          have.add(request.url);
        } catch {
          // quota: the rest is simply downloaded again
        }
      }
    }
  } catch {
    // worst case the clips are downloaded again; never block activation on it
  }
}

async function runPool(items, size, worker) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.all(lanes);
}

// ---- offline download (src/offline.ts) ---------------------------------------------
//
// Page -> worker: { type: 'OFFLINE_STATUS' | 'OFFLINE_DOWNLOAD', format: 'ogg' | 'm4a' }.
// Worker -> every window: { type: 'OFFLINE_PROGRESS', state: 'idle' | 'running' | 'done' |
// 'error', format, done, total, failed, audioDone, bytes } - `bytes` is the estimated size of
// what is still missing (for the button label); `audioDone` counts clips already cached. If the browser stops the worker mid-download (it may, after a
// few minutes), the page notices the silence and asks again; the next run only fetches what
// is still missing.

/** Every URL of the offline pack for one clip format: [absolute URL, cache name, cross-origin?, estimated bytes]. */
function packItems(format) {
  const items = PACK_FILES.map(([path, bytes]) => [absolute(path), cacheNameFor(path), false, bytes]);
  const clipBytes = AUDIO_BYTES_PER_CLIP[format] ?? 0;
  for (const hash of AUDIO_HASHES) items.push([`${AUDIO_BASE_URL}${hash}.${format}`, AUDIO_CACHE_NAME, true, clipBytes]);
  return items;
}

const sumBytes = (items) => items.reduce((sum, item) => sum + item[3], 0);
const countAudio = (items) => items.filter((item) => item[2]).length;

/** True once a newer worker has taken over (this one is `redundant`). */
function superseded() {
  const me = self.serviceWorker; // ServiceWorkerGlobalScope.serviceWorker (Chrome 120+, Safari 16.4+)
  return me ? me.state === 'redundant' : false; // older engines: no check, the run just finishes
}

/** The download in progress (one at a time, whatever the format), or null. */
let job = null;

async function broadcast(message) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windows) client.postMessage(message);
}

async function missingItems(format) {
  const items = packItems(format);
  const have = await cachedUrlSet([CACHE_NAME, ENGINE_CACHE_NAME, RUNTIME_CACHE_NAME, AUDIO_CACHE_NAME]);
  const missing = items.filter(([url]) => !have.has(url));
  return { total: items.length, missing, audioDone: AUDIO_HASHES.length - countAudio(missing), bytes: sumBytes(missing) };
}

async function reportStatus(format) {
  if (job) {
    await broadcast(job.progress());
    return;
  }
  const { total, missing, audioDone, bytes } = await missingItems(format);
  const done = total - missing.length;
  await broadcast({ type: 'OFFLINE_PROGRESS', state: missing.length === 0 ? 'done' : 'idle', format, done, total, failed: 0, audioDone, bytes });
}

function startDownload(format) {
  if (job) return broadcast(job.progress());
  let done = 0;
  let total = 0;
  let failed = 0;
  let lastSent = 0;
  let audioDone = 0;
  let bytes = 0;
  const progress = (state = 'running') => ({ type: 'OFFLINE_PROGRESS', state, format, done, total, failed, audioDone, bytes });
  job = { format, progress };
  const run = (async () => {
    const pending = await missingItems(format);
    total = pending.total;
    done = total - pending.missing.length;
    audioDone = pending.audioDone;
    bytes = pending.bytes;
    await broadcast(progress());
    await runPool(pending.missing, DOWNLOAD_CONCURRENCY, async ([url, cacheName, crossOrigin, size]) => {
      // Replaced by a newer worker ("Obnovit"): stop, so this one neither races the new run
      // nor re-creates caches the new worker's `activate` has just deleted.
      if (superseded()) return;
      let stored = false;
      for (let attempt = 0; attempt < 2 && !stored; attempt++) {
        try {
          const response = await fetch(url, crossOrigin ? { mode: 'cors', credentials: 'omit' } : { cache: 'no-cache' });
          stored = await putInCache(cacheName, url, response, crossOrigin);
        } catch {
          // offline / network error: retry once, then count it as failed
        }
      }
      if (stored) {
        done++;
        bytes = Math.max(0, bytes - size);
        if (crossOrigin) audioDone++;
      } else {
        failed++;
      }
      const now = Date.now();
      if (now - lastSent > 250) {
        lastSent = now;
        await broadcast(progress());
      }
    });
    return progress(failed === 0 && done === total ? 'done' : 'error');
  })();
  return run
    .catch(() => progress('error'))
    .then(async (final) => {
      job = null;
      await broadcast(final);
    });
}
