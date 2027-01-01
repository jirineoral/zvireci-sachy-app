/**
 * "Sova čte nahlas" (U1, non-reader pilot): pre-recorded narration of a lesson step's text,
 * generated deterministically by `scripts/lesson-audio/build.mjs` (Windows SAPI, the same
 * voice and text normalisation as the lesson-video pipeline — see `src/lessons/pronounce.ts`)
 * and served from the same Cloudflare R2 bucket/domain as the lesson videos
 * (https://videa.zvirecisachy.cz), under the `lesson-audio/` prefix — the binaries are never
 * committed to git (owner decision, 2026-09-28); only `audio-manifest.json` (text -> content
 * hash) is. It is NOT part of the main script (most visitors never open a lesson): the build
 * ships it as its own file (vite.config.ts) that `loadVoiceList()` fetches quietly after the app
 * has loaded, or when a lesson first needs it. The service worker precaches it, so it works
 * offline. Its URL is a fixed path plus `?v=<content hash>`: a rebuild changes the query (no
 * stale cache), and a client left open over a deploy still gets the current list instead of a
 * 404 (clips are content-addressed, so unchanged texts keep matching).
 *
 * Mirrors src/sounds.ts: `fetch()` + `decodeAudioData` (never an `<audio>` element, so the CSP
 * directive is `connect-src`, not `media-src`), the shared AudioContext that sounds.ts unlocks
 * on the first pointerdown/keydown, and "never throws" — a 404, a CORS failure, an undecodable
 * format or an old browser without Web Audio all just mean the read-aloud button stays hidden,
 * never an error the child sees. Offline (2026-12-19): the service worker caches every clip that
 * is played (cache-first, its own `skm-audio-*` cache) and can download all of them up front
 * (src/offline.ts) — a clip that is in neither place simply won't play offline; the button
 * hides once the fetch fails, exactly like any other failure.
 *
 * Only texts actually recorded (resolved with the "kuzlata" character — same default as the
 * video pipeline) have audio. `hasAudio` looks the *exact* text up in the manifest (null = the
 * list is not here yet), so a child
 * using a different piece set only hears the sentences whose wording does not depend on which
 * animal they picked; the ones that name it ("u tebe žabka …") stay silent and the button
 * hides, by design (see the README's note).
 *
 * `speak()` uses a generation counter (bumped by `stopSpeaking()`) so a clip whose fetch/decode
 * is still in flight when the step changes (or the lesson closes) never starts after being
 * superseded — without it, two clips could briefly overlap and the newer one could not be
 * stopped, because `current` would already have been overwritten by the stale one.
 */
import { getSharedAudioContext } from '../sounds';
import { clipUrl, isVoiceFormat, VOICE_FORMATS, type VoiceFormat } from './audio-urls';
import { pronounce } from './pronounce';

export const SPEAK_STORAGE_KEY = 'skm.speak';

/**
 * The clip format this browser decoded last time (`ogg` or `m4a`). Tried first, so Safari/iOS
 * (which may not decode Opus) does not request a useless .ogg before every .m4a, and the
 * offline download (src/offline.ts) fetches only the one format this device actually plays.
 */
export const VOICE_FORMAT_STORAGE_KEY = 'skm.voiceFormat';

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readVoiceFormat(): VoiceFormat | null {
  try {
    const value = storage()?.getItem(VOICE_FORMAT_STORAGE_KEY);
    return isVoiceFormat(value) ? value : null;
  } catch {
    return null;
  }
}

function rememberVoiceFormat(format: VoiceFormat): void {
  try {
    if (readVoiceFormat() !== format) storage()?.setItem(VOICE_FORMAT_STORAGE_KEY, format);
  } catch {
    // storage blocked: just probe again next time
  }
}

/** The remembered format first, then the rest in the default order. */
function formatsToTry(): VoiceFormat[] {
  const preferred = readVoiceFormat();
  return preferred ? [preferred, ...VOICE_FORMATS.filter((f) => f !== preferred)] : [...VOICE_FORMATS];
}

/**
 * Which clip format this browser can decode, the same way `loadBuffer` would find out:
 * the remembered one, else decode one real clip per format (an OfflineAudioContext, so no
 * user gesture is needed). Null when no clip could be fetched (offline, R2 down) — try later.
 */
export async function detectVoiceFormat(): Promise<VoiceFormat | null> {
  const known = readVoiceFormat();
  if (known) return known;
  if (!(await loadVoiceList())) return null;
  const hash = manifest?.values().next().value;
  const Ctor =
    (window as unknown as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext ??
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!hash || !Ctor) return null;
  let reachable = false;
  for (const format of VOICE_FORMATS) {
    // A bad mobile connection must not leave the download button on "Připravuji…" forever.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(clipUrl(hash, format), { signal: controller.signal });
      if (!res.ok) continue;
      reachable = true;
      const bytes = await res.arrayBuffer();
      await new Ctor(1, 1, 44100).decodeAudioData(bytes);
      rememberVoiceFormat(format);
      return format;
    } catch {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }
  // Fetched but nothing decoded: AAC is what Safari/iOS falls back to, so download that.
  return reachable ? 'm4a' : null;
}

/** Default OFF: read-aloud is an opt-in pilot, unlike the sound effects. */
export function readSpeakSetting(storage: Storage | null): boolean {
  try {
    return storage?.getItem(SPEAK_STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

export function writeSpeakSetting(storage: Storage | null, enabled: boolean): void {
  try {
    storage?.setItem(SPEAK_STORAGE_KEY, enabled ? 'on' : 'off');
  } catch (err) {
    console.warn('Could not persist the read-aloud setting', err);
  }
}

/** text -> clip hash; null until `loadVoiceList()` has succeeded. */
let manifest: ReadonlyMap<string, string> | null = null;
let manifestLoading: Promise<boolean> | null = null;

/** A stalled request must not keep every later tap waiting on it. */
const LIST_TIMEOUT_MS = 20_000;

/** Removes this one URL from every cache: a 200 that is not the list (a Wi-Fi login page) must not stay stored. */
async function forgetCachedList(url: string): Promise<void> {
  try {
    if (typeof caches === 'undefined') return;
    for (const name of await caches.keys()) await (await caches.open(name)).delete(url, { ignoreVary: true });
  } catch {
    // storage blocked: nothing to clean
  }
}

function parseEntries(body: string): Record<string, string> | null {
  try {
    return (JSON.parse(body) as { entries?: Record<string, string> }).entries ?? null;
  } catch {
    return null;
  }
}

async function fetchVoiceList(): Promise<boolean> {
  const url = `${import.meta.env.BASE_URL}${__AUDIO_LIST__}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const entries = parseEntries(await res.text()); // a dropped connection throws here, and nothing is removed
    if (!entries) {
      await forgetCachedList(url);
      throw new Error('not a clip list');
    }
    manifest = new Map(Object.entries(entries));
    return true;
  } catch (err) {
    console.warn('Could not load the read-aloud list', err);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Fetches the clip list once. Never rejects; a failure is not remembered, so the next call tries again. */
export function loadVoiceList(): Promise<boolean> {
  if (manifest) return Promise.resolve(true);
  manifestLoading ??= fetchVoiceList().finally(() => {
    manifestLoading = null;
  });
  return manifestLoading;
}

/** Fetches the list quietly once the page has loaded and is idle, unless "Zvuky" is off. */
export function preloadVoiceList(): void {
  const load = (): void => {
    if (voiceEnabled()) void loadVoiceList();
  };
  const whenIdle = (): void => {
    // Safari has no requestIdleCallback.
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(load, { timeout: 5_000 });
    else setTimeout(load, 1_500);
  };
  if (document.readyState === 'complete') whenIdle();
  else window.addEventListener('load', whenIdle, { once: true });
}

interface VoiceState {
  enabled: () => boolean;
  /** Decoded-buffer cache, insertion-ordered so the first key is the least recently used. */
  buffers: Map<string, AudioBuffer>;
  loading: Map<string, Promise<AudioBuffer | null>>;
  current: AudioBufferSourceNode | null;
  /** Bumped by `stopSpeaking()`; a pending `loadBuffer().then(...)` only plays if it still matches. */
  generation: number;
}

let state: VoiceState | null = null;

/** Decoded PCM is ~1 MB/clip; keep only the most recently used few, not all 1000+ forever. */
const MAX_CACHED_BUFFERS = 10;

/**
 * `enabled` is read fresh on every `speak()` call (the "Zvuky" toggle gates narration too, same
 * as sound effects) — this module never manages its own gesture-unlock listener, it reuses the
 * one src/sounds.ts already sets up. Safe to call more than once.
 */
export function initVoice(enabled: () => boolean): void {
  if (state) return;
  state = { enabled, buffers: new Map(), loading: new Map(), current: null, generation: 0 };
}

/** Whether narration is allowed to play at all right now (the "Zvuky" toggle) — for the 🔊 button's visibility. */
export function voiceEnabled(): boolean {
  try {
    return state?.enabled() ?? false;
  } catch {
    return false;
  }
}

/** Normalises `text` (same as the generator) and looks it up in the list; null = the list is not loaded yet. */
export function hasAudio(text: string): boolean | null {
  if (!text) return false;
  if (!manifest) return null;
  try {
    return manifest.has(pronounce(text));
  } catch {
    return false;
  }
}

function hashFor(text: string): string | null {
  try {
    return manifest?.get(pronounce(text)) ?? null;
  } catch {
    return null;
  }
}

/** Bumps a key to most-recently-used. */
function cacheGet(hash: string): AudioBuffer | undefined {
  if (!state) return undefined;
  const val = state.buffers.get(hash);
  if (val !== undefined) {
    state.buffers.delete(hash);
    state.buffers.set(hash, val);
  }
  return val;
}

/** Inserts as most-recently-used, evicting the least-recently-used entries past `MAX_CACHED_BUFFERS`. */
function cacheSet(hash: string, value: AudioBuffer): void {
  if (!state) return;
  state.buffers.delete(hash);
  state.buffers.set(hash, value);
  while (state.buffers.size > MAX_CACHED_BUFFERS) {
    const oldest = state.buffers.keys().next().value;
    if (oldest === undefined) break;
    state.buffers.delete(oldest);
  }
}

async function loadBuffer(hash: string): Promise<AudioBuffer | null> {
  const ctx = getSharedAudioContext();
  if (!state || !ctx) return null;
  const cached = cacheGet(hash);
  if (cached !== undefined) return cached;
  const pending = state.loading.get(hash);
  if (pending) return pending;

  const promise = (async (): Promise<AudioBuffer | null> => {
    for (const format of formatsToTry()) {
      try {
        const res = await fetch(clipUrl(hash, format));
        if (!res.ok) continue;
        const bytes = await res.arrayBuffer();
        const buffer = await ctx.decodeAudioData(bytes);
        rememberVoiceFormat(format);
        return buffer;
      } catch {
        continue; // this format isn't there, the browser can't decode it, a CORS/network failure — try the next
      }
    }
    return null;
  })();
  state.loading.set(hash, promise);
  const result = await promise.catch(() => null);
  // A failed load (network hiccup, transient 5xx, CORS misconfiguration) is never cached, so
  // the next `speak()` retries instead of the clip staying silent forever.
  if (result) cacheSet(hash, result);
  state.loading.delete(hash);
  return result;
}

/** Stops the clip currently playing (or about to start), if any. Always call on a step change, a lesson close, or "Zvuky"/"Sova čte nahlas" turning off. */
export function stopSpeaking(): void {
  if (!state) return;
  state.generation++; // invalidates any in-flight loadBuffer().then(...) from a previous speak()
  if (!state.current) return;
  try {
    state.current.stop();
  } catch {
    // already stopped/ended
  }
  state.current = null;
}

/**
 * Plays `text`'s recorded audio if it exists, Zvuky is on and the page has been unlocked. Called
 * before the list is there, it waits for it (unless `stopSpeaking()` comes first). Never throws.
 */
export function speak(text: string): void {
  try {
    if (!state) return;
    stopSpeaking(); // stop whatever is playing/pending first — also bumps the generation
    if (!state.enabled()) return;
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    // iOS/Safari: resume() must run synchronously inside the user-gesture call stack, same as
    // src/sounds.ts's play() — doing it after an `await` would be too late to count as "in the
    // gesture" and the clip would silently never play on iPhone.
    if (ctx.state !== 'running') void ctx.resume().catch(() => undefined);
    const gen = state.generation;
    const load = (): Promise<AudioBuffer | null> => {
      const hash = hashFor(text);
      return hash ? loadBuffer(hash) : Promise.resolve(null);
    };
    const pending = manifest ? load() : loadVoiceList().then((ok) => (ok && state?.generation === gen ? load() : null));
    void pending.then((buffer) => {
      if (!buffer || !state || state.generation !== gen) return; // superseded by a later speak()/stopSpeaking()
      const liveCtx = getSharedAudioContext();
      if (!liveCtx || liveCtx !== ctx) return;
      try {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.addEventListener('ended', () => {
          if (state?.current === source) state.current = null;
        });
        source.start();
        state.current = source;
      } catch (err) {
        console.warn('Could not play the read-aloud clip', err);
      }
    });
  } catch (err) {
    console.warn('Could not play the read-aloud clip', err);
  }
}
