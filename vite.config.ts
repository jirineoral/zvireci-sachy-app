import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv, type Plugin } from 'vite';

/** Build stamp for the footer / feedback form: short commit + its date, e.g. "1d80155 · 13. 9. 2026" (deterministic per commit). */
function buildStamp(): string {
  try {
    const commit = execSync('git rev-parse --short HEAD', { encoding: 'utf-8' }).trim();
    const [y, m, d] = execSync('git log -1 --format=%cs', { encoding: 'utf-8' }).trim().split('-').map(Number);
    return `${commit} · ${d}. ${m}. ${y}`;
  } catch {
    return 'dev';
  }
}

/**
 * The read-aloud clip list (text -> clip hash, src/lessons/audio-manifest.json) as a file of its
 * own instead of a part of the main script: `audio-manifest.json` in the site root, fetched by
 * src/lessons/voice.ts as `audio-manifest.json?v=<hash of its bytes>`. The path stays the same
 * across deploys on purpose (see voice.ts). scripts/build-sw.mjs computes the same hash from the
 * built file to precache it under that URL.
 */
const AUDIO_LIST_FILE = 'audio-manifest.json';

function audioList(): string {
  const { voice, entries } = JSON.parse(readFileSync(new URL('./src/lessons/audio-manifest.json', import.meta.url), 'utf-8'));
  return JSON.stringify({ voice, entries });
}

const audioListUrl = (source: string): string => `${AUDIO_LIST_FILE}?v=${createHash('sha256').update(source).digest('hex').slice(0, 12)}`;

function audioListFile(source: string): Plugin {
  return {
    name: 'skm-audio-list',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: AUDIO_LIST_FILE, source });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== `${server.config.base}${AUDIO_LIST_FILE}`) return next();
        res.setHeader('Content-Type', 'application/json');
        res.end(audioList());
      });
    },
  };
}

/**
 * Content Security Policy for the published build (docs/security-review.md, C4).
 *
 * GitHub Pages cannot send headers, so the policy ships as a <meta> tag. It is injected
 * only into the production HTML: the Vite dev server injects CSS through <style> elements
 * and would need 'unsafe-inline', which we refuse to ship. Verify any change to this list
 * by playing a game against the engine on `vite preview` and on the Pages URL.
 *
 *  - 'wasm-unsafe-eval': Stockfish is WebAssembly compiled in a Web Worker
 *    (WebAssembly.instantiateStreaming). Without it the engine fails and the app silently
 *    falls back to two-player mode. It permits wasm compilation only, not JS eval.
 *  - img-src data:: the built-in cburnett piece set is data:image/svg+xml in the bundled CSS.
 *  - img-src blob:: the player's own piece sets (MVP M1) are object URLs of PNGs that our
 *    own code re-encoded from sniffed uploads; no other blob: source exists.
 *  - img-src https://videa.zvirecisachy.cz: lesson video posters (src/video-player.ts).
 *  - connect-src 'self' https://api.chess.com https://lichess.org: sets.json, the wasm
 *    HEAD pre-check, the worker's wasm fetch, and the two external endpoints — the public
 *    chess.com API (Phase 15 import) and the Lichess broadcast API (Phase 16), both
 *    unauthenticated with CORS `*`.
 *  - connect-src https://videa.zvirecisachy.cz: "sova čte nahlas" read-aloud clips
 *    (src/lessons/voice.ts, 2026-09-28), moved off git into the same R2 bucket/domain as the
 *    lesson videos. Loaded with `fetch()` + `decodeAudioData` (never an `<audio>` element),
 *    so this is `connect-src`, not `media-src` — see the sound-effects note in
 *    docs/security-review.md for why that distinction matters. The bucket has a CORS rule
 *    for GET/HEAD from our own origins (2026-09-28 entry).
 *  - manifest-src 'self': the web app manifest (`public/manifest.webmanifest`, PWA/R12,
 *    2026-09-28) — without it `default-src 'none'` blocks the browser from fetching it.
 *    `worker-src 'self'` already covers the service worker registration itself.
 *  - frame-ancestors cannot be expressed in a <meta> policy; a header would be needed.
 *  - connect-src <relay>: the "Hrát s kamarádem" WebSocket (Phase 20) — only this origin.
 *  - Cloudflare Web Analytics (public site only, `--mode pages`): the beacon script from
 *    static.cloudflareinsights.com and its POST to cloudflareinsights.com. It counts page
 *    views and visits per day without cookies, fingerprinting or a visitor id (Cloudflare's
 *    "privacy-first" analytics) — the one third-party script the site loads, and only there.
 *  - media-src 'self' https://videa.zvirecisachy.cz: lesson explainer videos
 *    (src/video-player.ts) play through a plain `<video src>` element from our own
 *    Cloudflare R2 bucket. Sound effects (`src/sounds.ts`, `public/sounds/`) still load
 *    with `fetch()` + `decodeAudioData`, not an `<audio>`/`<video>` element, so they stay
 *    governed by `connect-src` (already `'self'`) rather than this entry.
 */
function csp(analytics: boolean, friendWs: string): string {
  return [
    "default-src 'none'",
    `script-src 'self' 'wasm-unsafe-eval'${analytics ? ' https://static.cloudflareinsights.com' : ''}`,
    "style-src 'self'",
    "img-src 'self' data: blob: https://videa.zvirecisachy.cz",
    "media-src 'self' https://videa.zvirecisachy.cz",
    `connect-src 'self' https://api.chess.com/pub/ https://lichess.org/api/broadcast/ https://videa.zvirecisachy.cz ${friendWs}${analytics ? ' https://cloudflareinsights.com' : ''}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/** Cloudflare Web Analytics site token for zvirecisachy.cz (public: it only identifies the site to count for). The beacon itself is loaded by src/analytics.ts (owner opt-out). */
const CF_BEACON_TOKEN = '827f2cbd704d40b0bd3917ac4c481f2e';

function cspMeta(analytics: boolean, friendWs: string): Plugin {
  return {
    name: 'skm-csp-meta',
    apply: 'build',
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp(analytics, friendWs) }, injectTo: 'head-prepend' as const }];
    },
  };
}

/** The relay's origin: `VITE_FRIEND_WS` from `.env.development.local` (the dev server against a local `wrangler dev`) or the public one. */
function friendWs(mode: string): string {
  const override = loadEnv(mode, process.cwd(), 'VITE_').VITE_FRIEND_WS;
  const allowed = mode === 'development' ? /^wss?:\/\/[a-z0-9.:-]+$/i : /^wss:\/\/[a-z0-9.:-]+$/i; // plaintext only for the dev server
  if (override && allowed.test(override)) return override;
  return 'wss://hra.zvirecisachy.cz';
}

export default defineConfig(({ mode }) => {
  const list = audioList();
  return {
    // `--mode pages` = the public site build: Cloudflare Web Analytics beacon + its CSP entries.
    plugins: [cspMeta(mode === 'pages', friendWs(mode)), audioListFile(list)],
    define: {
      __AUDIO_LIST__: JSON.stringify(audioListUrl(list)),
      __FRIEND_WS__: JSON.stringify(friendWs(mode)),
      __BUILD_STAMP__: JSON.stringify(buildStamp()),
      __CF_BEACON_TOKEN__: JSON.stringify(mode === 'pages' ? CF_BEACON_TOKEN : ''),
      // `--mode devsite` = the dev.zvirecisachy.cz build: banner in the footer, feedback link hidden
      // (test builds must not mix into the pilot's feedback), otherwise identical.
      __DEV_SITE__: JSON.stringify(mode === 'devsite'),
    },
  };
});
