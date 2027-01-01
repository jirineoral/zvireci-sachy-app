#!/usr/bin/env node
// Post-build step (backlog R12, step 1 - installable PWA): turns scripts/sw-template.js
// into dist/sw.js, filling in a build-derived cache version and the list of app-shell
// files to precache. Runs after `vite build` in every build script (npm run build,
// build:pages, build:dev-site) - see package.json.
//
// Why a separate script instead of a Vite plugin hook: the precache list depends on the
// finished `dist/` tree (hashed asset filenames only exist after the bundle is written),
// so this has to run as a distinct step after `vite build` returns, not during it.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import './ts-hooks.mjs';
// The same module the app builds its read-aloud clip URLs with (src/lessons/voice.ts), so the
// service worker's offline audio list can never drift from what the app actually requests.
const { AUDIO_BASE_URL, VOICE_FORMATS, clipUrl } = await import('../src/lessons/audio-urls.ts');

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const TEMPLATE = join(ROOT, 'scripts/sw-template.js');
const OUT = join(DIST, 'sw.js');
const AUDIO_MANIFEST = join(ROOT, 'src/lessons/audio-manifest.json');
const AUDIO_LIST_FILE = 'audio-manifest.json'; // the copy the app fetches, emitted by vite.config.ts

// Average clip size per format, measured on R2 on 2026-12-19 (25 random clips: .ogg ~25.5 kB,
// .m4a ~41.4 kB). Only used for the size shown on the "download for offline" button; the
// download itself uses the real list below.
const AUDIO_BYTES_PER_CLIP = { ogg: 25_500, m4a: 41_400 };

// Same-origin files fetched (non-fatally) while the worker installs, into the runtime/engine
// caches, if they are not cached yet. A first visit loads most of these BEFORE the worker
// controls the page, so the runtime strategies never see them - without this the app would
// boot offline with no engine, no splash, no lesson owl, no sounds and no default pieces.
// Only on a first install (or an engine upgrade) does this cost anything: later deploys find
// them already cached (skm-runtime and skm-engine-* outlive ordinary deploys).
function shouldWarm(relPath) {
  if (relPath.endsWith('.md')) return false;
  if (relPath.startsWith('engine/') && relPath.endsWith('.wasm')) return true;
  if (/^(splash|lessons|sounds|puzzles)\//.test(relPath)) return true;
  // seasons.json: without it an installed app that goes offline right after an update has no open season.
  if (['piece-sets/sets.json', 'piece-sets/seasons.json', 'piece-sets/animals/animals.json'].includes(relPath)) return true;
  // The default pair (src/piece-sets.ts DEFAULT_ANIMAL and its partner).
  return relPath.startsWith('piece-sets/animals/kuzlata/') || relPath.startsWith('piece-sets/animals/zabky/');
}

// The rest of the offline pack, fetched only by the explicit / home-screen offline download
// (src/offline.ts): every piece set (campaign opponents use all the animals) plus the warm list.
function shouldPack(relPath) {
  if (relPath.endsWith('.md')) return false;
  return shouldWarm(relPath) || relPath.startsWith('piece-sets/');
}

// The app shell: small, same-origin, needed to boot the UI and start an engine search.
// Everything else (the Stockfish .wasm; piece-sets/lessons/puzzles/sounds/splash) is
// cached on first use by the service worker's runtime strategies instead - see
// scripts/sw-template.js and docs/security-review.md, 2026-09-28.
function shouldPrecache(relPath) {
  if (relPath === 'index.html' || relPath === 'manifest.webmanifest' || relPath === 'compat.js') return true;
  if (relPath === 'soukromi.html' || relPath === 'THIRD-PARTY-NOTICES.txt') return true;
  if (relPath.startsWith('icons/')) return true;
  if (relPath === AUDIO_LIST_FILE) return true; // without it no read-aloud button works offline
  if (relPath.startsWith('assets/') && (relPath.endsWith('.js') || relPath.endsWith('.css'))) return true;
  // The Stockfish *loader* is ~20 kB and needed before any search can start; the .wasm
  // next to it is several MB and is deliberately left to runtime caching (see below).
  if (relPath === 'engine/stockfish-19-lite-single.js') return true;
  return false;
}

function audioListUrl() {
  const version = createHash('sha256').update(readFileSync(join(DIST, AUDIO_LIST_FILE))).digest('hex').slice(0, 12);
  const url = `${AUDIO_LIST_FILE}?v=${version}`;
  const assets = join(DIST, 'assets');
  if (!readdirSync(assets).some((f) => f.endsWith('.js') && readFileSync(join(assets, f), 'utf-8').includes(url))) {
    throw new Error(`build-sw: no script asks for ${url}`);
  }
  return url;
}

function walk(dir, base = dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, base, out);
    } else {
      out.push(posix.relative(base.split('\\').join('/'), full.split('\\').join('/')));
    }
  }
  return out;
}

/** Hashes a set of dist-relative files' own contents (order-independent path+bytes), first 12 hex chars. */
function hashFiles(relPaths) {
  const hash = createHash('sha256');
  let totalBytes = 0;
  for (const relPath of [...relPaths].sort()) {
    const buf = readFileSync(join(DIST, relPath));
    hash.update(relPath);
    hash.update(buf);
    totalBytes += buf.length;
  }
  return { version: hash.digest('hex').slice(0, 12), totalBytes };
}

function main() {
  const allFiles = walk(DIST);
  const precacheFiles = allFiles.filter(shouldPrecache).sort();
  if (!precacheFiles.includes(AUDIO_LIST_FILE)) throw new Error(`build-sw: dist/${AUDIO_LIST_FILE} missing`);
  if (!precacheFiles.includes('index.html')) throw new Error('build-sw: dist/index.html missing - run vite build first');

  const { version, totalBytes } = hashFiles(precacheFiles);

  // The engine files get their OWN version, hashed from their own content only - so a
  // deploy that doesn't touch Stockfish (nearly every deploy) does not bump this, and the
  // runtime-cached .wasm (see scripts/sw-template.js) is never force-refetched for no
  // reason. It only changes when the engine actually does (a stockfish package bump).
  const engineFiles = allFiles.filter((f) => f.startsWith('engine/'));
  const { version: engineVersion } = hashFiles(engineFiles);

  // '/' is what an actual navigation requests; '/index.html' is the literal file. Both
  // point at the same bytes, so precache both under the URLs a request could plausibly use.
  // The read-aloud clip list is requested as `?v=<hash of its bytes>` (vite.config.ts), so that
  // is the URL to precache it under. Fail the build if the app asks for anything else.
  const urls = ['/', ...precacheFiles.map((p) => (p === AUDIO_LIST_FILE ? `/${audioListUrl()}` : `/${p}`))];

  // Read-aloud audio (src/lessons/audio-manifest.json -> src/lessons/audio-urls.ts). Its cache
  // is versioned by the clip list itself, never by the build: a deploy that does not touch the
  // lesson audio keeps the ~30-50 MB already downloaded. Clip names are content hashes, so a
  // changed list only means some clips came or went; the worker carries the rest over.
  const manifest = JSON.parse(readFileSync(AUDIO_MANIFEST, 'utf-8'));
  const audioHashes = [...new Set(Object.values(manifest.entries ?? {}))].sort();
  if (audioHashes.some((h) => !/^[0-9a-f]{16}$/.test(h))) throw new Error('build-sw: unexpected hash in audio-manifest.json');
  const audioVersion = createHash('sha256')
    .update(JSON.stringify({ base: AUDIO_BASE_URL, voice: manifest.voice, formats: VOICE_FORMATS, hashes: audioHashes }))
    .digest('hex')
    .slice(0, 12);
  // Fail the build if the shared URL scheme ever stops being "<base><hash>.<format>", which is
  // what the worker's own URL check (sw-template.js, audioHashOf) relies on.
  if (clipUrl('0123456789abcdef', 'ogg') !== `${AUDIO_BASE_URL}0123456789abcdef.ogg`) throw new Error('build-sw: clipUrl scheme changed');

  const warmUrls = allFiles.filter(shouldWarm).sort().map((p) => `/${p}`);
  const packFiles = allFiles.filter(shouldPack).sort();
  const packBytes = packFiles.reduce((sum, p) => sum + statSync(join(DIST, p)).size, 0);

  const template = readFileSync(TEMPLATE, 'utf-8');
  const fill = (text, placeholder, value) => {
    if (!text.includes(placeholder)) throw new Error(`build-sw: ${placeholder} missing from the template`);
    return text.replace(placeholder, () => value);
  };
  let sw = template;
  sw = fill(sw, '__CACHE_VERSION__', version);
  sw = fill(sw, '__ENGINE_VERSION__', engineVersion);
  sw = fill(sw, '__PRECACHE_URLS__', JSON.stringify(urls));
  sw = fill(sw, '__WARM_URLS__', JSON.stringify(warmUrls));
  // [path, bytes] - the sizes only feed the "asi N MB" estimate of what is still missing.
  sw = fill(sw, '__PACK_FILES__', JSON.stringify(packFiles.map((p) => [`/${p}`, statSync(join(DIST, p)).size])));
  sw = fill(sw, '__AUDIO_VERSION__', audioVersion);
  sw = fill(sw, '__AUDIO_BASE_URL__', JSON.stringify(AUDIO_BASE_URL));
  sw = fill(sw, '__AUDIO_FORMATS__', JSON.stringify(VOICE_FORMATS));
  sw = fill(sw, '__AUDIO_HASHES__', JSON.stringify(audioHashes));
  sw = fill(sw, '__AUDIO_BYTES_PER_CLIP__', JSON.stringify(AUDIO_BYTES_PER_CLIP));
  writeFileSync(OUT, sw);

  const wasmPath = allFiles.find((f) => f.endsWith('.wasm'));
  const wasmBytes = wasmPath ? statSync(join(DIST, wasmPath)).size : 0;
  console.log(`build-sw: dist/sw.js written - version ${version}, ${precacheFiles.length} files precached (${(totalBytes / 1024).toFixed(0)} kB)`);
  console.log(`build-sw: engine version ${engineVersion} (${engineFiles.length} files) - not precached, cached on first use`);
  console.log(`build-sw: install warms ${warmUrls.length} files; offline pack ${packFiles.length} files (${(packBytes / 1024 / 1024).toFixed(1)} MB)`);
  console.log(`build-sw: audio version ${audioVersion} (${audioHashes.length} clips per format)`);
  if (wasmPath) {
    console.log(`build-sw: NOT precached - ${wasmPath} (${(wasmBytes / 1024 / 1024).toFixed(1)} MB); warmed at install / cached on first use instead`);
  }
}

main();
