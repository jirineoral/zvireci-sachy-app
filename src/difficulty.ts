/**
 * Difficulty ladder. All levels drive Stockfish through `Skill Level` plus a depth cap
 * (one strength mechanism only). The two weakest levels additionally pick their move at
 * random among the engine's top `topMoves` candidates that lie within `topWindowCp` of
 * the best one (MultiPV of the same weak search): the opponent stays coherent — a hanging
 * piece is still saved when every alternative loses it — but varies its play and misses
 * the finer points. This replaced "a share of uniformly random legal moves" (Phase 4),
 * which read as oblivious rather than weak: quiet pawn pushes while a rook hangs (MVP
 * release, 2026-09-13, docs/phase-7-plan.md M5). `DIFFICULTIES` is the single place to change
 * the numbers of the menu levels, `CAMPAIGN` those of the campaign opponents.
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
  // for adults and strong juniors; the children's ladder 1–6 and the campaign
  // (level 1 to level 6) stay below it. The label is the same for every character.
  { level: 7, label: '7 · Velmistr', options: { skillLevel: 20 }, limits: { depth: 14, movetimeMs: 1500 }, topMoves: 1, topWindowCp: 0 },
];

/** The campaign spans the children's ladder only. */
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

/** How one campaign opponent plays. */
type CampaignRow = Pick<Difficulty, 'options' | 'limits' | 'topMoves' | 'topWindowCp'>;

/** Draws the move among the best `topMoves` lines of a depth 1 search (like levels 1 and 2). */
const drawn = (topMoves: number, topWindowCp: number, movetimeMs: number): CampaignRow =>
  ({ options: { skillLevel: 0, multiPv: topMoves }, limits: { depth: 1, movetimeMs }, topMoves, topWindowCp });

/** Stockfish's own Skill Level (like levels 3 to 6). It picks among 4 lines; `lines` = 5 makes it a little weaker. */
const skilled = (skillLevel: number, depth: number, movetimeMs: number, lines?: number): CampaignRow =>
  ({ options: lines ? { skillLevel, multiPv: lines } : { skillLevel }, limits: { depth, movetimeMs }, topMoves: 1, topWindowCp: 0 });

/**
 * The campaign's opponents, weakest first; the first is level 1 and the last is level 6.
 * They have their own table because numbers interpolated between the menu levels do not give
 * a strength between them: the eighth opponent lost to the seventh, and the twelfth and the
 * fifteenth were the same as the one before (2027-01-01, progress.md). Set by matches with
 * Stockfish 19; check every change with `scripts/match-engines.mjs --mode climb`.
 */
const CAMPAIGN: readonly CampaignRow[] = [
  difficulty(1),
  drawn(9, 269, 300),
  drawn(8, 228, 300),
  drawn(7, 205, 300),
  drawn(6, 186, 300),
  drawn(6, 160, 350),
  drawn(5, 140, 350),
  drawn(5, 105, 400),
  drawn(4, 90, 400),
  drawn(4, 60, 450),
  drawn(3, 35, 500),
  skilled(2, 3, 550),
  skilled(3, 3, 600),
  skilled(4, 3, 650),
  skilled(5, 4, 750, 5),
  skilled(5, 4, 800),
  skilled(6, 5, 900, 5),
  difficulty(6),
];

/**
 * The campaign's strength at ladder point `x` in [1, 6] (Phase 11): the nearest row of
 * `CAMPAIGN`. With 18 opponents every one gets its own row.
 */
export function campaignDifficulty(x: number): Difficulty {
  const clamped = Math.min(CAMPAIGN_MAX_LEVEL, Math.max(1, Number.isFinite(x) ? x : DEFAULT_DIFFICULTY));
  const row = CAMPAIGN[Math.round(((clamped - 1) / (CAMPAIGN_MAX_LEVEL - 1)) * (CAMPAIGN.length - 1))];
  return {
    level: Math.round(clamped) as DifficultyLevel,
    label: `Kampaň (${decimal(clamped, 1)})`,
    options: row.options,
    limits: row.limits,
    topMoves: row.topMoves,
    topWindowCp: row.topWindowCp,
  };
}
