/**
 * Resume a game after the page was closed: the game in progress is kept in `localStorage`
 * (`skm.savedGame`) after every ply and offered again at the next start. Browser-local only —
 * no account, no server. Only a plain game (against the computer or two people at one board)
 * is kept; a game over a link, a puzzle, a training position, a campaign game and a finished
 * game are not. Pure data + validation here; the controller decides when to save/clear.
 */
import { Chess } from 'chess.js';
import { GLYPH_CLASS, type Glyph } from './feedback';
import type { PlyRecord } from './review';

export const SAVED_GAME_KEY = 'skm.savedGame';
/** A game older than this is not offered any more (a child's forgotten game from last month). */
export const SAVED_GAME_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
/** Defensive cap on the stored move list (a real game is far shorter). */
const MAX_PLIES = 600;
const ID_PATTERN = /^[a-z0-9-]+$/;

export interface SavedGame {
  v: 1;
  savedAt: number;
  /** The moves from the standard start position. */
  sans: string[];
  humanColor: 'w' | 'b';
  twoPlayer: boolean;
  /** Selected difficulty level (1–7). */
  level: number;
  /** Take-backs left (null = unlimited). */
  undosLeft: number | null;
  /** Per-ply move feedback (glyphs), same length as `sans`. */
  plies: (PlyRecord | null)[];
  /** The computer's character id (view data; null = none / classic pieces). */
  opponent: string | null;
  /** The player's character (a random one is drawn per game, so the save must remember it). */
  player: string | null;
}

function isGlyph(v: unknown): v is Glyph {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(GLYPH_CLASS, v);
}

function cleanPly(raw: unknown): PlyRecord | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const ply: PlyRecord = {
    glyph: isGlyph(r.glyph) ? r.glyph : null,
    betterSan: typeof r.betterSan === 'string' ? r.betterSan : null,
  };
  if (typeof r.evalCp === 'number' && Number.isFinite(r.evalCp)) ply.evalCp = r.evalCp;
  if (typeof r.bestSan === 'string') ply.bestSan = r.bestSan;
  return ply;
}

/**
 * Parses and validates what `localStorage` holds: the moves must replay from the start
 * position, the game must not be over, and it must be fresh enough. Anything else → null.
 */
export function parseSavedGame(raw: string | null, now: number = Date.now()): SavedGame | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.v !== 1) return null;
  if (typeof d.savedAt !== 'number' || !Number.isFinite(d.savedAt)) return null;
  if (now - d.savedAt > SAVED_GAME_MAX_AGE_MS || d.savedAt - now > 24 * 60 * 60 * 1000) return null;
  if (!Array.isArray(d.sans) || d.sans.length === 0 || d.sans.length > MAX_PLIES) return null;
  if (!d.sans.every((s) => typeof s === 'string')) return null;
  if (d.humanColor !== 'w' && d.humanColor !== 'b') return null;
  if (typeof d.twoPlayer !== 'boolean') return null;
  if (typeof d.level !== 'number' || !Number.isInteger(d.level) || d.level < 1 || d.level > 7) return null;
  if (d.undosLeft !== null && !(typeof d.undosLeft === 'number' && Number.isInteger(d.undosLeft) && d.undosLeft >= 0)) return null;
  const opponent = typeof d.opponent === 'string' && ID_PATTERN.test(d.opponent) ? d.opponent : null;
  const player = typeof d.player === 'string' && ID_PATTERN.test(d.player) ? d.player : null;

  const chess = new Chess();
  try {
    for (const san of d.sans as string[]) chess.move(san);
  } catch {
    return null;
  }
  if (chess.isGameOver()) return null;

  const rawPlies = Array.isArray(d.plies) ? d.plies : [];
  const plies: (PlyRecord | null)[] = (d.sans as string[]).map((_, i) => cleanPly(rawPlies[i]));
  return {
    v: 1,
    savedAt: d.savedAt,
    sans: d.sans as string[],
    humanColor: d.humanColor,
    twoPlayer: d.twoPlayer,
    level: d.level,
    undosLeft: d.undosLeft as number | null,
    plies,
    opponent,
    player,
  };
}

export function readSavedGame(storage: Storage | null, now: number = Date.now()): SavedGame | null {
  try {
    return parseSavedGame(storage?.getItem(SAVED_GAME_KEY) ?? null, now);
  } catch {
    return null; // storage blocked
  }
}

/** Writes the game, or removes the key for null. A blocked or full storage is not an error. */
export function writeSavedGame(storage: Storage | null, game: SavedGame | null): void {
  try {
    if (!storage) return;
    if (game === null) {
      if (storage.getItem(SAVED_GAME_KEY) !== null) storage.removeItem(SAVED_GAME_KEY);
    } else storage.setItem(SAVED_GAME_KEY, JSON.stringify(game));
  } catch (err) {
    console.warn('Could not store the game in progress', err);
  }
}
