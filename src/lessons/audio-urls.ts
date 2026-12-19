/**
 * Where the "sova čte nahlas" read-aloud clips live, in one place shared by the app
 * (src/lessons/voice.ts, src/offline.ts) and the build (scripts/build-sw.mjs, which imports
 * this file through scripts/ts-hooks.mjs to derive the service worker's offline audio list).
 * Keep it dependency-free: node imports it directly, without Vite.
 */

/** Same R2 bucket/domain as the lesson videos (src/lessons/videos.ts); different prefix. */
export const AUDIO_BASE_URL = 'https://videa.zvirecisachy.cz/lesson-audio/';

/** Every clip exists in both formats; the app tries them in this order (Opus first, AAC for Safari/iOS). */
export const VOICE_FORMATS = ['ogg', 'm4a'] as const;
export type VoiceFormat = (typeof VOICE_FORMATS)[number];

export function isVoiceFormat(value: unknown): value is VoiceFormat {
  return typeof value === 'string' && (VOICE_FORMATS as readonly string[]).includes(value);
}

/** `hash` is the 16-hex content hash from audio-manifest.json. */
export function clipUrl(hash: string, format: VoiceFormat): string {
  return `${AUDIO_BASE_URL}${hash}.${format}`;
}
