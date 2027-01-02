/**
 * „Zkus to lépe“: the child replays the positions just before their own mistakes and looks
 * for a better move. Pure logic — which positions, whether a move is good enough, and what
 * the panel says. The controller owns the board and the engine; nothing here touches the DOM.
 */
import { Chess, type Color } from 'chess.js';
import { MATE_SCORE, type PvLine, type UciMove } from './engine';
import { uciToMove, winningChances } from './feedback';
import type { GameRecord } from './games';
import { czechSan } from './notation';

/** At most this many positions per game: enough to learn from, short enough for a child. */
export const BETTER_MAX_POSITIONS = 5;

/**
 * "Practically as good as the best move": the move may lose at most this much in winning
 * chances (scale -1…1, the same one that marks mistakes) against the engine's best move.
 * Why 0.05: half of the smallest loss the review marks at all (`?!`, 0.1), so an accepted
 * move can never be one the review would criticise; it is about a quarter of a pawn in a
 * level position, which is within the noise of the short search (depth 12 / 0.7 s) —
 * asking for less would reject equal moves by chance.
 */
export const BETTER_MAX_CHANCE_LOSS = 0.05;
/**
 * A short mate (this many moves at most, the move itself included) is something a child
 * should find: the other move has to mate too, at most BETTER_MATE_SLACK moves later.
 */
export const BETTER_SHORT_MATE = 3;
export const BETTER_MATE_SLACK = 2;
/**
 * A longer mate is no such lesson, and the short search sees it in one line and not in the
 * next. It counts as being this far ahead (a rook), so any move that clearly wins passes.
 */
export const BETTER_LONG_MATE_CP = 500;
/** Mate-normalised scores are ±(MATE_SCORE - moves); anything this close to it is a mate. */
const MATE_ZONE = MATE_SCORE - 500;

export interface BetterPosition {
  /** Index into `sans` of the mistake: the position to solve is the one before this move. */
  ply: number;
  /** Winning chances thrown away by the move (-1…1 scale). */
  loss: number;
}

type Analysed = Pick<GameRecord, 'startFen' | 'sans' | 'plies' | 'startEvalCp' | 'startBestSan' | 'humanColor'>;

/** Every position of the game has been evaluated (`Analyzovat partii` ran to the end). */
export function isAnalysed(record: Analysed): boolean {
  return (
    record.startEvalCp !== undefined &&
    record.plies.length === record.sans.length &&
    record.plies.every((p) => p !== null && p.evalCp !== undefined)
  );
}

/** The player's own `?` and `??` moves, the biggest loss first, at most BETTER_MAX_POSITIONS. */
export function selectPositions(record: Analysed): BetterPosition[] {
  const human = record.humanColor;
  if (human === null) return [];
  const first: Color = new Chess(record.startFen).turn();
  const other: Color = first === 'w' ? 'b' : 'w';
  const sign = human === 'w' ? 1 : -1; // evals are stored from white's point of view
  const found: (BetterPosition & { cp: number })[] = [];
  for (let ply = 0; ply < record.sans.length; ply++) {
    if ((ply % 2 === 0 ? first : other) !== human) continue;
    const data = record.plies[ply];
    if (!data || (data.glyph !== '?' && data.glyph !== '??')) continue;
    const before = ply === 0 ? record.startEvalCp : record.plies[ply - 1]?.evalCp;
    if (before === undefined || data.evalCp === undefined) continue;
    found.push({
      ply,
      loss: winningChances(sign * before) - winningChances(sign * data.evalCp),
      cp: sign * (before - data.evalCp),
    });
  }
  found.sort((a, b) => b.loss - a.loss || b.cp - a.cp || a.ply - b.ply);
  return found.slice(0, BETTER_MAX_POSITIONS).map(({ ply, loss }) => ({ ply, loss }));
}

/** Solved positions remembered with the game; anything unexpected in the stored value is ignored. */
export function solvedPlies(record: Pick<GameRecord, 'betterSolved'>): number[] {
  const stored: unknown = record.betterSolved;
  return Array.isArray(stored) ? stored.filter((n): n is number => Number.isInteger(n) && n >= 0) : [];
}

/** The engine's best move (SAN) in the position before `ply`, as the analysis stored it. */
export function storedBestSan(record: Analysed, ply: number): string | null {
  const stored = ply === 0 ? record.startBestSan : record.plies[ply - 1]?.bestSan;
  return stored ?? record.plies[ply]?.betterSan ?? null;
}

/** Both scores from the mover's point of view, each for the position after the move. */
export function isAsGood(bestScore: number, score: number): boolean {
  if (score >= bestScore) return true;
  // Scores are of the position after the move: a mate in n reads MATE_SCORE - (n - 1).
  if (bestScore > MATE_SCORE - BETTER_SHORT_MATE) return score >= bestScore - BETTER_MATE_SLACK;
  if (bestScore >= MATE_ZONE) bestScore = BETTER_LONG_MATE_CP;
  return winningChances(bestScore) - winningChances(score) <= BETTER_MAX_CHANCE_LOSS;
}

/** Full-strength analysis of one position; null when cancelled or the engine is gone. */
export type Analyse = (fen: string) => Promise<PvLine[] | null>;

/**
 * Score (mover's point of view) of playing `san` after the moves `prefix`. A finished game
 * needs no engine (repetition included, hence the replay); forced replies are played out
 * first, because Stockfish answers a one-move position with a depth-1 score.
 */
export async function scoreMove(startFen: string, prefix: readonly string[], san: string, analyse: Analyse): Promise<number | null> {
  const chess = new Chess(startFen);
  for (const s of prefix) chess.move(s);
  const mover = chess.turn();
  chess.move(san);
  for (let i = 0; i < 8 && !chess.isGameOver(); i++) {
    const legal = chess.moves();
    if (legal.length !== 1) break;
    chess.move(legal[0]);
  }
  if (chess.isCheckmate()) return chess.turn() === mover ? -MATE_SCORE : MATE_SCORE;
  if (chess.isGameOver()) return 0;
  const lines = await analyse(chess.fen());
  const best = lines?.find((l) => l.multipv === 1);
  if (!best) return null;
  return chess.turn() === mover ? best.scoreCp : -best.scoreCp;
}

export interface Attempt {
  startFen: string;
  /** The game's moves up to the position being solved. */
  prefix: readonly string[];
  /** The child's move now, and the one made in the game (SAN). */
  san: string;
  gameSan: string;
  /** The engine's best move from the analysis, when stored. */
  bestSan: string | null;
}

export interface Verdict {
  good: boolean;
  /** The child found the engine's own move. */
  best: boolean;
}

/** The engine's best move for the position after `prefix` (SAN); null when it cannot say. */
export async function findBestSan(startFen: string, prefix: readonly string[], analyse: Analyse): Promise<string | null> {
  const chess = new Chess(startFen);
  for (const s of prefix) chess.move(s);
  const lines = await analyse(chess.fen());
  const uci: UciMove | undefined = lines?.find((l) => l.multipv === 1)?.pv[0];
  if (!uci) return null;
  try {
    return chess.move(uciToMove(uci)).san;
  } catch {
    return null;
  }
}

/** Is the child's move good enough? Null = no answer (cancelled, engine gone): accept nothing. */
export async function judgeAttempt(attempt: Attempt, analyse: Analyse): Promise<Verdict | null> {
  const { startFen, prefix, san, gameSan } = attempt;
  if (san === gameSan) return { good: false, best: false }; // the mistake itself, whatever a new search says
  const bestSan = attempt.bestSan ?? (await findBestSan(startFen, prefix, analyse));
  if (bestSan === null) return null;
  if (san === bestSan) return { good: true, best: true };
  // Both moves are measured the same way now, so the two scores are comparable.
  const bestScore = await scoreMove(startFen, prefix, bestSan, analyse);
  if (bestScore === null) return null;
  const score = await scoreMove(startFen, prefix, san, analyse);
  if (score === null) return null;
  return { good: isAsGood(bestScore, score), best: false };
}

export type BetterPhase =
  | 'two' // a game of two people: nobody's mistakes are "yours"
  | 'unknown' // an imported game without a known colour
  | 'engine' // not analysed yet and the engine is not there
  | 'analysing'
  | 'none' // no `?` / `??` of the player
  | 'allSolved'
  | 'try'
  | 'checking'
  | 'solved'
  | 'revealed'
  | 'summary';

export type BetterAction = 'start' | 'hint' | 'solution' | 'next' | 'all' | 'unsolved' | 'close';

export interface BetterViewInput {
  phase: BetterPhase;
  engine: 'loading' | 'ready' | 'failed';
  side: Color;
  /** 1-based number of the position, and how many there are in this run. */
  number: number;
  count: number;
  /** Solved / offered positions of the whole game (the summary). */
  solved: number;
  total: number;
  wrong: number;
  hinted: boolean;
  /** The move made in the game, and the best one (English SAN). */
  gameSan: string | null;
  bestSan: string | null;
  foundBest: boolean;
}

export interface BetterView {
  /** The status line. */
  status: string;
  message: string;
  buttons: { action: BetterAction; label: string }[];
  /** The child's king. */
  bubble: string | null;
}

const ENGINE_FAILED = 'Engine se nepodařilo spustit, takže tah teď neumím posoudit a žádný neuznám. Zkus to za chvíli znovu.';
const ENGINE_LOADING = 'Ještě načítám engine, chvilku počkej.';

/** What the panel shows. `{zvuk}` in the bubble is the speaker's noise (filled by the caller). */
export function betterView(v: BetterViewInput): BetterView {
  const view: BetterView = { status: 'Zkus to lépe', message: '', buttons: [], bubble: null };
  const add = (action: BetterAction, label: string): void => void view.buttons.push({ action, label });
  const position = `Zkus to lépe — pozice ${v.number} z ${v.count}`;
  const side = v.side === 'w' ? 'bílé' : 'černé';
  const onward = (): void => add('next', v.number < v.count ? 'Další pozice' : 'Hotovo');

  switch (v.phase) {
    case 'two':
      view.message = 'Tuhle partii hráli dva hráči u jedné desky, takže nevím, které chyby jsou tvoje. „Zkus to lépe“ funguje v partiích proti počítači nebo s kamarádem přes odkaz.';
      break;
    case 'unknown':
      view.message = 'U téhle vložené partie nevím, které figurky byly tvoje, takže nevím, které chyby opravovat. Projít si ji můžeš v rozboru.';
      break;
    case 'engine':
      if (v.engine === 'failed') view.message = ENGINE_FAILED;
      else if (v.engine === 'loading') view.message = ENGINE_LOADING;
      else {
        view.message = 'Engine už běží. Můžeme začít.';
        add('start', 'Začít');
      }
      break;
    case 'analysing':
      view.message = 'Nejdřív si celou partii projdu a najdu, kde to šlo lépe. Chvilku počkej…';
      break;
    case 'none':
      view.message = 'V téhle partii nemáš žádnou chybu ani hrubou chybu. Paráda, není co opravovat!';
      break;
    case 'allSolved':
      view.message = 'Všechny pozice z téhle partie už máš vyřešené. Chceš si je projít znovu?';
      add('all', 'Projít znovu');
      break;
    case 'try':
      view.status = `${position}: hledáš tah za ${side}.`;
      if (v.engine !== 'ready') {
        view.message = v.engine === 'failed' ? ENGINE_FAILED : ENGINE_LOADING;
        break;
      }
      view.bubble = v.wrong === 0 ? 'Tady to půjde líp!' : 'Hm… zkusím to jinak.';
      if (v.hinted) {
        view.message = v.wrong > 2 ? 'Ještě ne. Můžeš to zkusit znovu, nebo ti ukážu řešení.' : 'Nápověda: táhni figurkou v kroužku.';
        add('solution', 'Ukázat řešení');
      } else if (v.wrong >= 2) {
        view.message = 'Ještě to není ono, ale vůbec to nevadí. Chceš nápovědu?';
        add('hint', 'Nápověda');
      } else if (v.wrong === 1) {
        view.message = 'Tohle ještě ne. Zkus to znovu.';
      } else {
        view.message = `V partii tady přišel tah ${czechSan(v.gameSan ?? '')}. Najdi lepší!`;
      }
      break;
    case 'checking':
      view.status = position; // the status line adds „hodnotím…“ itself
      view.message = 'Koukám na tvůj tah…';
      break;
    case 'solved':
      view.status = `${position}: vyřešeno!`;
      view.message = v.foundBest ? 'Výborně, to je on! Tenhle tah je mnohem lepší.' : 'Dobrý tah! Je prakticky stejně dobrý jako ten, který našel počítač.';
      view.bubble = '{zvuk} Teď je to mnohem lepší!';
      onward();
      break;
    case 'revealed':
      view.status = `${position}: řešení.`;
      view.message = `Lepší byl tah ${czechSan(v.bestSan ?? '')} (zelená šipka). Příště ho určitě uvidíš.`;
      view.bubble = 'Aha! Tohle si zapamatuju.';
      onward();
      break;
    case 'summary':
      view.message = `Hotovo! Vyřešené pozice: ${v.solved} z ${v.total}.`;
      if (v.solved < v.total) add('unsolved', 'Zkusit nevyřešené');
      break;
  }
  add('close', 'Zpět k rozboru');
  return view;
}
