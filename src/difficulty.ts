/**
 * Difficulty ladder. All levels drive Stockfish through `Skill Level` plus a depth cap
 * (one strength mechanism only). The two weakest levels additionally pick their move at
 * random among the engine's top `topMoves` candidates that lie within `topWindowCp` of
 * the best one (MultiPV of the same weak search): the opponent stays coherent — a hanging
 * piece is still saved when every alternative loses it — but varies its play and misses
 * the finer points. This replaced "a share of uniformly random legal moves" (Phase 4),
 * which read as oblivious rather than weak: quiet pawn pushes while a rook hangs (MVP
 * release, 2026-09-13, docs/phase-7-plan.md M5). This table is the single place to change
 * the numbers.
 *
 * Levels 1–6 belong to the engine version: they were set by matches so that Stockfish 19
 * plays about as strongly as Stockfish 18 did with the previous numbers (2026-12-31,
 * progress.md, scripts/match-engines.mjs). Repeat that when the engine changes. Skill Level
 * picks its weakened move after iteration `skillLevel + 1`, or at the depth cap when that
 * comes first: this is why level 4 (skill 4, depth 1) is weaker than level 5 (skill 3, depth 3).
 * Level 3 is the exception: it was made stronger than before, because it did not beat level 2.
 */
import { decimal } from './czech';
import type { EngineOptions, SearchLimits } from './engine';

export type DifficultyLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface Difficulty {
  level: DifficultyLevel;
  label: string;
  options: EngineOptions;
  limits: SearchLimits;
  /** The move is drawn at random among the engine's best `topMoves` lines (1 = always the best). */
  topMoves: number;
  /** Candidates worse than the best line by more than this (centipawns) are never drawn. */
  topWindowCp: number;
}

export const DIFFICULTIES: readonly Difficulty[] = [
  { level: 1, label: '1 · Jikra', options: { skillLevel: 0, multiPv: 10 }, limits: { depth: 1, movetimeMs: 300 }, topMoves: 10, topWindowCp: 310 },
  { level: 2, label: '2 · Pulec', options: { skillLevel: 0, multiPv: 6 }, limits: { depth: 1, movetimeMs: 300 }, topMoves: 6, topWindowCp: 170 },
  { level: 3, label: '3 · Žabka', options: { skillLevel: 1 }, limits: { depth: 1, movetimeMs: 400 }, topMoves: 1, topWindowCp: 0 },
  { level: 4, label: '4 · Skokan', options: { skillLevel: 4 }, limits: { depth: 1, movetimeMs: 500 }, topMoves: 1, topWindowCp: 0 },
  { level: 5, label: '5 · Ropucha', options: { skillLevel: 3 }, limits: { depth: 3, movetimeMs: 700 }, topMoves: 1, topWindowCp: 0 },
  { level: 6, label: '6 · Žabí král', options: { skillLevel: 6 }, limits: { depth: 5, movetimeMs: 1000 }, topMoves: 1, topWindowCp: 0 },
  // Pilot feedback (P2): adults beat level 6 at once. Level 7 is the engine at full strength
  // for adults and strong juniors; the children's ladder 1–6 and the campaign (interpolated
  // over 1–6) are unchanged. The label is the same for every character.
  { level: 7, label: '7 · Velmistr', options: { skillLevel: 20 }, limits: { depth: 14, movetimeMs: 1500 }, topMoves: 1, topWindowCp: 0 },
];

/** The campaign interpolates over the children's ladder only. */
export const CAMPAIGN_MAX_LEVEL = 6;

export const DEFAULT_DIFFICULTY: DifficultyLevel = 3;

export function difficulty(level: DifficultyLevel): Difficulty {
  const found = DIFFICULTIES.find((d) => d.level === level);
  if (!found) throw new Error(`Unknown difficulty level ${level}`);
  return found;
}

export function isDifficultyLevel(value: number): value is DifficultyLevel {
  return DIFFICULTIES.some((d) => d.level === value);
}

/**
 * The campaign's own level 3. Level 3 of the menu was made stronger on 2026-12-31 so that it
 * beats level 2; with this one the opponents around it (8th and 9th of 18) are not noticeably harder than
 * they were with Stockfish 18. Slightly weaker than the old level 3, because skill 1 is
 * reached only on the way to level 4.
 */
const CAMPAIGN_LEVEL_3: Pick<Difficulty, 'options' | 'limits'> = { options: { skillLevel: 0, multiPv: 5 }, limits: { depth: 1, movetimeMs: 400 } };

/** Skill Level picks among at least this many lines, whatever MultiPV says (Stockfish). */
const SKILL_MIN_LINES = 4;

function campaignLevel(level: DifficultyLevel): Difficulty {
  return level === 3 ? { ...difficulty(3), ...CAMPAIGN_LEVEL_3 } : difficulty(level);
}

/**
 * A point on the ladder between two levels (campaign, Phase 11): `x` in [1, 6], the
 * numbers linearly interpolated between the neighbouring levels and rounded. `x = 3.5`
 * plays between "Žabka" and "Skokan"; whole numbers reproduce the table, except level 3
 * (`CAMPAIGN_LEVEL_3`).
 */
export function interpolateDifficulty(x: number): Difficulty {
  const clamped = Math.min(CAMPAIGN_MAX_LEVEL, Math.max(1, Number.isFinite(x) ? x : DEFAULT_DIFFICULTY));
  const lo = campaignLevel(Math.floor(clamped) as DifficultyLevel);
  const hi = campaignLevel(Math.ceil(clamped) as DifficultyLevel);
  const t = clamped - Math.floor(clamped);
  const lerp = (a: number, b: number): number => Math.round(a + (b - a) * t);
  const topMoves = lerp(lo.topMoves, hi.topMoves);
  const options: EngineOptions = { skillLevel: lerp(lo.options.skillLevel, hi.options.skillLevel) };
  const skillLines = lerp(lo.options.multiPv ?? SKILL_MIN_LINES, hi.options.multiPv ?? SKILL_MIN_LINES);
  if (topMoves > 1) options.multiPv = topMoves;
  else if (skillLines > SKILL_MIN_LINES) options.multiPv = skillLines;
  return {
    level: Math.round(clamped) as DifficultyLevel,
    label: `Kampaň (${decimal(clamped, 1)})`,
    options,
    limits: { depth: lerp(lo.limits.depth, hi.limits.depth), movetimeMs: lerp(lo.limits.movetimeMs, hi.limits.movetimeMs) },
    topMoves,
    topWindowCp: lerp(lo.topWindowCp, hi.topWindowCp),
  };
}
