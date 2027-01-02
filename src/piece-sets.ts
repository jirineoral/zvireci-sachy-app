/**
 * Piece sets as data. Reads `public/piece-sets/sets.json` and, for the "Hlavy" style,
 * the character library `public/piece-sets/animals/animals.json`. Pure view state: nothing
 * here touches the game, the board bridge or the engine.
 *
 * Two kinds of style ("family", the "Figurky" selector):
 *  - a *library* family: the player picks a character, an opponent (or random) and a
 *    colour (or random); the white side shows the white character's `light/` pieces and
 *    the black side the black character's `dark/` pieces. Each character's stylesheet is
 *    scoped by classes on <html> (`skm-white-<id>`, `skm-black-<id>`), so the board, the
 *    promotion dialog and the spectators follow automatically.
 *  - a *pair* family (Phase 5A): one folder per "which animal is white"; the set is
 *    resolved from (family, animal, colour). `cburnett` is the built-in pair.
 *  - a *user* family (MVP M1/M2): twelve optional blobs uploaded by the player, styled
 *    through a constructed stylesheet (CSSOM, so `style-src 'self'` is not involved) with
 *    the same `<html>`-class scoping; missing pieces show the built-in classic ones.
 *
 * Fallbacks: a missing/invalid manifest or a stylesheet that fails to load leaves the
 * bundled cburnett styling (src/styles/pieces.css) in place, so the board stays playable.
 */
import type { Color } from 'chess.js';
import { PIECE_CODES, type PieceCode, type UserSet } from './user-sets';
import type { SeasonDef } from './seasons';

/** A character of the library (id, Czech names, noises, difficulty labels). */
export interface Animal {
  id: string;
  /** Nominative plural ("kůzlata", "hadi"). */
  name: string;
  /** Accusative after "Hraju za …" ("kůzlata", "hady"). */
  za: string;
  /** The king's own noise in the review bubbles. */
  sound: string;
  /** The noise when one of their pieces is captured. */
  hurt: string;
  /** Six difficulty labels, weakest first; null = the default (frog) ladder names. */
  levels: string[] | null;
  /** Seasonal character: the id of its season in seasons.json (offered only in that window); null = always. */
  season: string | null;
  /** Stand-in artwork until the real sheet is drawn: shown on the dev site and under a test override only. */
  placeholder: boolean;
}

/** Characters a random opponent draw never picks (still choosable by hand). */
const NOT_RANDOM_OPPONENTS: ReadonlySet<string> = new Set(['jezulatka']);

export interface AnimalLibrary {
  board: { light: string; dark: string };
  animals: readonly Animal[];
}

/** The legacy pair sets keep the 5A animal ids. */
export type PairAnimal = 'kuzlata' | 'zabky';

export interface PieceSet {
  id: string;
  name: string;
  family: string;
  /** Pair sets: which animal the white pieces are; null for sets without animals. */
  whiteAnimal: PairAnimal | null;
  pair: string;
  board: { light: string; dark: string };
  /** Absolute stylesheet URL, or null for the built-in bundled styling. */
  stylesheet: string | null;
  /** Library folder name (e.g. "animals") when this entry is a character library. */
  library: string | null;
}

export interface PieceFamily {
  id: string;
  name: string;
  sets: readonly PieceSet[];
  /** Non-null when the family is a character library (and it loaded). */
  library: AnimalLibrary | null;
  /** Non-null for a family made of the player's own uploaded pieces. */
  userSet: UserSet | null;
}

export const USER_FAMILY_PREFIX = 'user-';
const USER_BOARD = { light: '#dce6f0', dark: '#8fa3bd' };

/** 'two' = two players at one board (B7): white below, no engine. */
export type ColorPreference = 'random' | Color | 'two';
/** 'random' or a character id. */
export type OpponentPreference = string;
/** Character theme: ordinary animals + the normal board, or only the open season's characters + its board. */
export type Theme = 'standard' | 'season';

export interface PieceSetManager {
  readonly families: readonly PieceFamily[];
  readonly familyId: string | null;
  /** True when the current family is a loaded character library. */
  readonly isLibrary: boolean;
  readonly animals: readonly Animal[];
  /** Every character of the library regardless of the theme (campaign ladder, lookups); [] outside a library. */
  readonly allAnimals: readonly Animal[];
  /** True when the library has seasonal characters available now (the theme switch is shown). */
  readonly hasSeasonal: boolean;
  /** The open season (its window, the dev site or a test override) when it has characters, else null. */
  readonly season: SeasonDef | null;
  /**
   * The effective theme: 'season' only while the stored choice (default on) is on AND
   * seasonal characters are available; otherwise always 'standard'.
   */
  readonly theme: Theme;
  /**
   * `gameRunning`: the characters of the running game stay as they are, the theme applies to
   * the next game (the board palette changes at once). No-op without seasonal characters.
   */
  setTheme(theme: Theme, gameRunning?: boolean): void;
  /** The player's character id (library) / pair animal (pair families). */
  readonly animal: string;
  /** The player's choice in the current theme: a character id, or 'random' (seasonal theme only; drawn per game). */
  readonly animalPreference: string;
  /**
   * The character the player has in the campaign: always the standard-theme choice (the campaign
   * ladder has ordinary characters only), whatever the theme is. Equals `animal` in the standard theme.
   */
  readonly campaignPlayer: string;
  readonly opponentPreference: OpponentPreference;
  readonly colorPreference: ColorPreference;
  /** The colour the human plays in the current game. */
  readonly humanColor: Color;
  /** The character of a colour in the current game; null outside a library family. */
  animalOf(color: Color): Animal | null;
  setFamily(id: string): void;
  setAnimal(id: string): void;
  setOpponentPreference(pref: OpponentPreference): void;
  setColorPreference(pref: ColorPreference): void;
  /** Draws the colour of the next game from the preference (the controller asks for it). */
  drawColor(): Color;
  /**
   * A new game starts with this colour: re-draws a random opponent, re-applies the styling.
   * `keep`: characters already drawn for this game (a game with a friend after a reload) —
   * a 'random' preference takes them instead of drawing again.
   */
  startGame(color: Color, keep?: { player: string; opponent: string | null } | null): void;
  /** The computer opponent drawn or chosen for our side, whatever a friend's pick shows instead. */
  readonly localOpponent: string | null;
  /**
   * A game from the last visit is put back: the same colour and, when the character still
   * exists in the current family, the same opponent (else a fresh draw). Nothing is stored.
   */
  restoreGame(color: Color, opponentId: string | null, playerId: string | null): void;
  /**
   * Campaign (Phase 11): the next games are against this character regardless of the
   * stored preference; null lifts it. Not persisted. Applies to the view at once.
   * `gameRunning` (when lifting): the running game keeps its characters until the next game starts.
   */
  forceOpponent(id: string | null, gameRunning?: boolean): void;
  /**
   * Game with a friend (Phase 20): the other side shows the friend's own pick, seasonal or not,
   * even when it is the same character as ours. View only: the drawn opponent and the stored
   * choices stay and come back when null lifts it. The id comes from another device: one that no
   * character library of the game holds is ignored (nothing changes).
   */
  setRemoteOpponent(id: string | null): void;
  /** The friend's character while the board shows it, else null. */
  readonly remoteOpponent: string | null;
  /** Same-origin URL of a character's piece image (library families only). */
  characterImage(id: string, variant: 'light' | 'dark', role: 'K' | 'Q' | 'R' | 'B' | 'N' | 'P'): string | null;
  /** Adds or replaces the player's own set as a family and selects it. */
  useUserSet(set: UserSet): void;
  /** Removes a user family; falls back to the first family when it was selected. */
  removeUserSet(id: string): void;
}

export interface PieceSetOptions {
  baseUrl: string;
  /** The chessground wrapper (`.cg-wrap`) that carries --board-light / --board-dark. */
  boardEl: HTMLElement;
  storage: Storage | null;
  /** The player's own sets, already read from storage. */
  userSets?: readonly UserSet[];
  /** The open season (see seasons.ts `pickSeason`); only its seasonal characters are loaded. */
  season?: SeasonDef | null;
  /** A test override is active: placeholder characters are allowed outside the dev site. */
  allowPlaceholders?: boolean;
}

export const FAMILY_STORAGE_KEY = 'skm.pieceFamily';
export const ANIMAL_STORAGE_KEY = 'skm.animal';
export const OPPONENT_STORAGE_KEY = 'skm.opponent';
export const COLOR_STORAGE_KEY = 'skm.color';
/**
 * Per-season keys, `<base>.<season id>` (e.g. `skm.animal.season.masopust`): each season keeps its own
 * on/off ('on' = seasonal theme, the default; 'off' = standard) and its own player and opponent choice,
 * so a pick returns with its season next year. The standard keys above stay the standard theme's.
 */
export const SEASON_STORAGE_KEY = 'skm.season';
export const SEASON_ANIMAL_STORAGE_KEY = 'skm.animal.season';
export const SEASON_OPPONENT_STORAGE_KEY = 'skm.opponent.season';
/** Christmas keys of the first seasonal switch, read for "vanoce" while its own key is unset. */
const LEGACY_CHRISTMAS_KEYS: Readonly<Record<string, string>> = {
  [SEASON_STORAGE_KEY]: 'skm.christmas',
  [SEASON_ANIMAL_STORAGE_KEY]: 'skm.animal.xmas',
  [SEASON_OPPONENT_STORAGE_KEY]: 'skm.opponent.xmas',
};
/** The only season of the earlier `{from, to}` animals.json entries (see validateAnimal). */
const LEGACY_SEASON_ID = 'vanoce';
/** <html> class that switches the board to a season's palette (see board.css). */
export const seasonBoardClass = (seasonId: string): string => `skm-board-${seasonId}`;
/** Pre-5A key; migrated to the family key once and removed. */
const LEGACY_SET_STORAGE_KEY = 'skm.pieceSetId';
const LINK_ATTR = 'data-piece-set';
const ID_PATTERN = /^[a-z0-9-]+$/;
const PAIR_ANIMALS: readonly PairAnimal[] = ['kuzlata', 'zabky'];
const DEFAULT_ANIMAL = 'kuzlata';
/** The seasonal theme starts with a random player character (a new one each game). */
const DEFAULT_SEASON_PREFERENCE = 'random';
const HTML_CLASS_PREFIX = 'skm-';

export function otherPairAnimal(animal: PairAnimal): PairAnimal {
  return animal === 'kuzlata' ? 'zabky' : 'kuzlata';
}

/** Pair families: the set whose white pieces are the right animal, else the first entry. */
export function resolvePair(family: PieceFamily, animal: string, color: Color): PieceSet {
  if (!isPairAnimal(animal)) return family.sets[0];
  const wantedWhite = color === 'w' ? animal : otherPairAnimal(animal);
  return family.sets.find((s) => s.whiteAnimal === wantedWhite) ?? family.sets[0];
}

export async function initPieceSets(opts: PieceSetOptions): Promise<PieceSetManager> {
  const season = opts.season ?? null;
  const families: PieceFamily[] = await loadFamilies(opts.baseUrl, season?.id ?? null, __DEV_SITE__ || opts.allowPlaceholders === true);
  for (const set of opts.userSets ?? []) families.push(userFamily(set));
  let familyId: string | null = null;
  let animal = DEFAULT_ANIMAL; // the effective player character (derived from the preference on each apply)
  // Player and opponent preferences are kept per theme, so switching back and forth restores each one.
  const preferredAnimal: Record<Theme, string> = { standard: DEFAULT_ANIMAL, season: DEFAULT_SEASON_PREFERENCE };
  const preferredOpponent: Record<Theme, OpponentPreference> = { standard: 'random', season: 'random' };
  let redrawPlayer = true; // a 'random' player preference draws a new character on the next resolve
  let deferCharacters = false; // the theme was changed mid-game: keep the running game's characters until startGame
  let colorPreference: ColorPreference = 'random';
  let humanColor: Color = 'w';
  let opponent: string | null = null; // the drawn/chosen opponent of the current game
  let forcedOpponent: string | null = null; // campaign: overrides the preference while set
  let remoteOpponent: string | null = null; // a friend's own pick: shown instead of `opponent`
  let appliedPairSet: PieceSet | null = null;
  const seasonId = season?.id ?? '';
  const sKey = (base: string): string => `${base}.${seasonId}`;
  let seasonOn = readSeasonKey(opts.storage, SEASON_STORAGE_KEY, seasonId) !== 'off'; // stored choice, default on

  const family = (): PieceFamily | null => families.find((f) => f.id === familyId) ?? null;
  const library = (): AnimalLibrary | null => family()?.library ?? null;
  // `library().animals` holds every character available today; the theme only decides which of
  // them are offered (pickers, random draws), never what is rendered.
  const hasSeasonal = (): boolean => families.some((f) => f.library?.animals.some((a) => a.season !== null));
  const theme = (): Theme => (seasonOn && hasSeasonal() ? 'season' : 'standard');
  // Pair and user families know no themes: they use the standard slot.
  const slot = (): Theme => (library() !== null ? theme() : 'standard');
  const inTheme = (a: Animal): boolean => (theme() === 'season' ? a.season !== null : a.season === null);
  const choosable = (): readonly Animal[] => (library()?.animals ?? []).filter(inTheme);
  const findAnimal = (id: string | null): Animal | null => choosable().find((a) => a.id === id) ?? null;
  // Rendering never depends on the theme.
  const findAny = (id: string | null): Animal | null => library()?.animals.find((a) => a.id === id) ?? null;
  // The character on the other side of the board.
  const shownOpponent = (): string | null => (findAny(remoteOpponent) ? remoteOpponent : opponent);
  // The campaign's character: the standard-theme choice (the ladder has ordinary characters only).
  const standardPlayer = (lib: AnimalLibrary): Animal => {
    const ordinary = lib.animals.filter((a) => a.season === null);
    return ordinary.find((a) => a.id === preferredAnimal.standard) ?? ordinary.find((a) => a.id === DEFAULT_ANIMAL) ?? ordinary[0] ?? lib.animals[0];
  };
  const resolvePlayer = (lib: AnimalLibrary): Animal => {
    if (deferCharacters) {
      const keep = findAny(animal); // a running game keeps its characters
      if (keep) return keep;
    }
    if (forcedOpponent !== null) return standardPlayer(lib);
    const t = theme();
    if (preferredAnimal[t] === 'random') {
      const keep = redrawPlayer ? null : findAnimal(animal); // one draw per game, stable across re-applies
      redrawPlayer = false;
      return keep ?? drawPlayer() ?? lib.animals[0];
    }
    return findAnimal(preferredAnimal[t]) ?? (t === 'standard' ? findAnimal(DEFAULT_ANIMAL) : null) ?? choosable()[0] ?? lib.animals[0];
  };
  // A random player character from the theme, avoiding an explicitly chosen opponent (no mirror match).
  const drawPlayer = (): Animal | null => {
    const pool = choosable();
    const pref = preferredOpponent[slot()];
    const avoid = pref !== 'random' ? pref : opponent; // the chosen opponent, else the one already drawn
    const others = pool.filter((a) => a.id !== avoid);
    const from = others.length > 0 ? others : pool;
    return from.length > 0 ? from[Math.floor(Math.random() * from.length)] : null;
  };
  // Is this character fine as the current opponent? A running game and the campaign keep theirs
  // whatever the theme offers.
  const opponentFits = (id: string | null): boolean => (deferCharacters || forcedOpponent !== null ? findAny(id) : findAnimal(id)) !== null;
  // The seasonal board belongs to the library (animal characters) family only; user and pair sets keep their own.
  const seasonBoard = (): boolean => theme() === 'season' && library() !== null && season !== null;
  const htmlClasses = (classes: string[]): void => setHtmlClasses(seasonBoard() && season ? [...classes, seasonBoardClass(season.id)] : classes);

  const pickOpponent = (): string | null => {
    if (!library()) return null;
    if (forcedOpponent !== null && forcedOpponent !== animal && findAny(forcedOpponent)) return forcedOpponent; // campaign: ordinary characters, whatever the theme
    const pref = preferredOpponent[slot()];
    if (pref !== 'random' && findAnimal(pref)) return pref;
    // The baby Jesus set is never drawn as a random opponent; children pick it on purpose only.
    const pool0 = choosable();
    const drawable = pool0.filter((a) => !NOT_RANDOM_OPPONENTS.has(a.id));
    const others = drawable.filter((a) => a.id !== animal);
    // Only the player's own character left: mirror it rather than draw outside the theme or a never-random one.
    const pool = others.length > 0 ? others : drawable.length > 0 ? drawable : pool0;
    return pool[Math.floor(Math.random() * pool.length)].id;
  };

  const applyBoard = (board: { light: string; dark: string }): void => {
    if (seasonBoard()) {
      // Inline values would beat the stylesheet: let `html.skm-board-<id> .cg-wrap` colour the board.
      opts.boardEl.style.removeProperty('--board-light');
      opts.boardEl.style.removeProperty('--board-dark');
      return;
    }
    opts.boardEl.style.setProperty('--board-light', board.light);
    opts.boardEl.style.setProperty('--board-dark', board.dark);
  };

  const apply = (): void => {
    const f = family();
    if (!f) return;
    if (f.userSet) {
      removePairLinks();
      appliedPairSet = null;
      userStyles.ensure(f.userSet);
      htmlClasses([`${HTML_CLASS_PREFIX}user-${f.userSet.id}`]);
      applyBoard(USER_BOARD);
      return;
    }
    if (f.library) {
      const librarySet = f.sets.find((s) => s.library !== null) ?? f.sets[0];
      const player = resolvePlayer(f.library);
      animal = player.id;
      if (!opponentFits(opponent)) opponent = pickOpponent();
      const other = shownOpponent() ?? player.id;
      const white = humanColor === 'w' ? player.id : other;
      const black = humanColor === 'w' ? other : player.id;
      removePairLinks();
      appliedPairSet = null;
      ensureAnimalLink(opts.baseUrl, librarySet.library ?? 'animals', white);
      if (black !== white) ensureAnimalLink(opts.baseUrl, librarySet.library ?? 'animals', black);
      htmlClasses([`${HTML_CLASS_PREFIX}white-${white}`, `${HTML_CLASS_PREFIX}black-${black}`]);
      applyBoard(f.library.board);
      return;
    }
    htmlClasses([]);
    animal = preferredAnimal.standard;
    const set = resolvePair(f, animal, humanColor);
    if (set === appliedPairSet) return;
    appliedPairSet = set;
    applyPairStylesheet(set);
    applyBoard(set.board);
  };

  if (families.length > 0) {
    const stored = readFamily(opts.storage, families);
    familyId = stored.familyId ?? families[0].id;
    readThemePreferences(opts.storage, families, stored.legacyAnimal, seasonId, preferredAnimal, preferredOpponent);
    animal = preferredAnimal.standard;
    colorPreference = readColor(opts.storage);
    apply();
  }

  return {
    get families() {
      return families;
    },
    get familyId() {
      return familyId;
    },
    get isLibrary() {
      return library() !== null;
    },
    get animals() {
      return choosable();
    },
    get allAnimals() {
      return library()?.animals ?? [];
    },
    get hasSeasonal() {
      return hasSeasonal();
    },
    get season() {
      return hasSeasonal() ? season : null;
    },
    get theme() {
      return theme();
    },
    setTheme(next: Theme, gameRunning = false): void {
      if (!hasSeasonal()) return;
      seasonOn = next === 'season';
      writeStored(opts.storage, sKey(SEASON_STORAGE_KEY), seasonOn ? 'on' : 'off');
      appliedPairSet = null; // force the board colours to be re-applied
      deferCharacters = gameRunning;
      apply();
    },
    get animal() {
      return animal;
    },
    get animalPreference() {
      return preferredAnimal[slot()];
    },
    get campaignPlayer() {
      const lib = library();
      return lib ? standardPlayer(lib).id : animal;
    },
    get opponentPreference() {
      return preferredOpponent[slot()];
    },
    get colorPreference() {
      return colorPreference;
    },
    get humanColor() {
      return humanColor;
    },
    animalOf(color: Color): Animal | null {
      if (!library()) return null;
      return color === humanColor ? findAny(animal) : findAny(shownOpponent());
    },
    setFamily(id: string): void {
      if (!families.some((f) => f.id === id)) {
        console.warn(`Unknown piece-set family "${id}"`);
        return;
      }
      familyId = id;
      apply();
      writeStored(opts.storage, FAMILY_STORAGE_KEY, id);
    },
    setAnimal(id: string): void {
      const lib = library();
      const t = slot();
      const random = id === 'random' && lib !== null && t === 'season';
      const valid = random || (lib ? findAnimal(id) !== null : isPairAnimal(id));
      if (!valid) {
        console.warn(`Unknown animal "${id}"`);
        return;
      }
      preferredAnimal[t] = id;
      if (random) {
        redrawPlayer = true;
        apply(); // draws the character now (view-only until the next game, like any choice)
        writeStored(opts.storage, sKey(SEASON_ANIMAL_STORAGE_KEY), id);
        return;
      }
      animal = id;
      if (opponent === id && preferredOpponent[t] === 'random') opponent = pickOpponent(); // never mirror by accident
      apply();
      writeStored(opts.storage, t === 'season' ? sKey(SEASON_ANIMAL_STORAGE_KEY) : ANIMAL_STORAGE_KEY, id);
    },
    setOpponentPreference(pref: OpponentPreference): void {
      if (pref !== 'random' && !findAnimal(pref)) {
        console.warn(`Unknown opponent "${pref}"`);
        return;
      }
      const t = slot();
      preferredOpponent[t] = pref;
      if (pref !== 'random') opponent = pref; // an explicit choice applies at once (view-only)
      if (pref === animal && preferredAnimal[t] === 'random') redrawPlayer = true; // a random player never mirrors it
      apply();
      writeStored(opts.storage, t === 'season' ? sKey(SEASON_OPPONENT_STORAGE_KEY) : OPPONENT_STORAGE_KEY, pref);
    },
    setColorPreference(pref: ColorPreference): void {
      colorPreference = pref;
      writeStored(opts.storage, COLOR_STORAGE_KEY, pref);
    },
    drawColor(): Color {
      if (colorPreference === 'random') return Math.random() < 0.5 ? 'w' : 'b';
      return colorPreference === 'two' ? 'w' : colorPreference;
    },
    startGame(color: Color, keep = null): void {
      humanColor = color;
      deferCharacters = false;
      redrawPlayer = true; // a random player gets a new character every game
      if (keep && preferredAnimal[slot()] === 'random' && findAnimal(keep.player)) {
        animal = keep.player;
        redrawPlayer = false;
      }
      const lib = library();
      if (lib) animal = resolvePlayer(lib).id; // the theme may have changed since the last game
      if (preferredOpponent[slot()] === 'random' || forcedOpponent !== null) {
        opponent = keep && forcedOpponent === null && findAnimal(keep.opponent) ? keep.opponent : pickOpponent();
      }
      apply();
    },
    get localOpponent() {
      return opponent;
    },
    restoreGame(color: Color, opponentId: string | null, playerId: string | null): void {
      humanColor = color;
      const lib = library();
      // Saved in the other theme (an ordinary game finished after a season opened, or the switch was
      // flipped since): like a theme change mid-game, it keeps its characters until the next game.
      const offTheme = (id: string | null): boolean => id !== null && findAny(id) !== null && findAnimal(id) === null;
      deferCharacters = lib !== null && findAny(playerId) !== null && findAny(opponentId) !== null && (offTheme(playerId) || offTheme(opponentId));
      if (lib) {
        // A random player keeps the character the saved game was played with.
        if (playerId !== null && (deferCharacters || findAnimal(playerId))) {
          animal = playerId;
          redrawPlayer = false;
        }
        animal = resolvePlayer(lib).id;
      }
      opponent = opponentId !== null && opponentId !== animal && opponentFits(opponentId) ? opponentId : pickOpponent();
      apply();
    },
    forceOpponent(id: string | null, gameRunning = false): void {
      if (id !== null && !findAny(id)) {
        console.warn(`Unknown campaign opponent "${id}"`);
        return;
      }
      forcedOpponent = id;
      deferCharacters = gameRunning;
      const lib = library();
      if (lib) animal = resolvePlayer(lib).id; // the campaign plays with the standard-theme character
      if (!deferCharacters) opponent = pickOpponent(); // deferred: the running game keeps its opponent
      apply();
    },
    setRemoteOpponent(id: string | null): void {
      // Only ids of the game's own character lists get in (the id names a stylesheet and a CSS class).
      if (id !== null && !families.some((f) => f.library?.animals.some((a) => a.id === id))) return;
      if (id === remoteOpponent) return;
      remoteOpponent = id;
      apply();
    },
    get remoteOpponent() {
      return findAny(remoteOpponent) ? remoteOpponent : null;
    },
    characterImage(id, variant, role): string | null {
      const f = family();
      if (!f?.library || !findAny(id)) return null;
      const folder = f.sets.find((s) => s.library !== null)?.library ?? 'animals';
      return `${opts.baseUrl}piece-sets/${folder}/${id}/${variant}/${role}.png`;
    },
    useUserSet(set: UserSet): void {
      const fam = userFamily(set);
      const at = families.findIndex((f) => f.id === fam.id);
      if (at >= 0) families[at] = fam;
      else families.push(fam);
      userStyles.drop(set.id); // a replaced set gets a fresh stylesheet and fresh object URLs
      familyId = fam.id;
      apply();
      writeStored(opts.storage, FAMILY_STORAGE_KEY, fam.id);
    },
    removeUserSet(id: string): void {
      const famId = USER_FAMILY_PREFIX + id;
      const at = families.findIndex((f) => f.id === famId);
      if (at < 0) return;
      families.splice(at, 1);
      userStyles.drop(id);
      if (familyId === famId) {
        familyId = families[0]?.id ?? null;
        if (familyId) writeStored(opts.storage, FAMILY_STORAGE_KEY, familyId);
        apply();
      }
    },
  };
}

function userFamily(set: UserSet): PieceFamily {
  const pseudo: PieceSet = {
    id: USER_FAMILY_PREFIX + set.id,
    name: `Moje: ${set.name}`,
    family: USER_FAMILY_PREFIX + set.id,
    whiteAnimal: null,
    pair: 'user',
    board: USER_BOARD,
    stylesheet: null,
    library: null,
  };
  return { id: pseudo.id, name: pseudo.name, sets: [pseudo], library: null, userSet: set };
}

// ---- user sets: constructed stylesheets ------------------------------------------------
const ROLE_NAME: Record<string, string> = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight', P: 'pawn' };

/** One constructed stylesheet per user set, rules only for the pieces it has. */
const userStyles = {
  sheets: new Map<string, { sheet: CSSStyleSheet; urls: string[] }>(),
  ensure(set: UserSet): void {
    if (this.sheets.has(set.id)) return;
    const sheet = new CSSStyleSheet();
    const urls: string[] = [];
    const scope = `html.${HTML_CLASS_PREFIX}user-${set.id} .cg-wrap piece`;
    for (const code of PIECE_CODES) {
      const blob = set.pieces[code as PieceCode];
      if (!blob) continue;
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const color = code[0] === 'w' ? 'white' : 'black';
      sheet.insertRule(
        `${scope}.${ROLE_NAME[code[1]]}.${color} { background-image: url("${url}"); background-size: contain; background-position: center; background-repeat: no-repeat; }`,
      );
    }
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    this.sheets.set(set.id, { sheet, urls });
  },
  drop(id: string): void {
    const entry = this.sheets.get(id);
    if (!entry) return;
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== entry.sheet);
    for (const url of entry.urls) URL.revokeObjectURL(url);
    this.sheets.delete(id);
  },
};

function isPairAnimal(value: unknown): value is PairAnimal {
  return typeof value === 'string' && (PAIR_ANIMALS as readonly string[]).includes(value);
}

// ---- manifests --------------------------------------------------------------------------
async function loadFamilies(baseUrl: string, seasonId: string | null, allowPlaceholders: boolean): Promise<PieceFamily[]> {
  const sets = await loadSets(baseUrl);
  const byId = new Map<string, PieceSet[]>();
  for (const set of sets) {
    const list = byId.get(set.family) ?? [];
    list.push(set);
    byId.set(set.family, list);
  }
  const families: PieceFamily[] = [];
  for (const [id, members] of byId) {
    const libraryEntry = members.find((s) => s.library !== null);
    const library = libraryEntry ? await loadLibrary(baseUrl, libraryEntry.library as string, seasonId, allowPlaceholders) : null;
    if (libraryEntry && !library) continue; // unusable library: the family disappears, fallback styling stays
    families.push({ id, name: members[0].name, sets: members, library, userSet: null });
  }
  return families;
}

async function fetchJson(url: string): Promise<unknown | null> {
  try {
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (err) {
    console.error(`${url} could not be loaded`, err);
    return null;
  }
}

async function loadSets(baseUrl: string): Promise<PieceSet[]> {
  const raw = await fetchJson(`${baseUrl}piece-sets/sets.json`);
  if (raw === null) {
    console.error('Piece-set manifest missing; using built-in pieces');
    return [];
  }
  if (!Array.isArray(raw)) {
    console.error('Piece-set manifest is not an array; using built-in pieces');
    return [];
  }
  const sets: PieceSet[] = [];
  for (const entry of raw) {
    const set = validateSet(entry, baseUrl);
    if (set) sets.push(set);
    else console.warn('Ignoring invalid piece-set entry', entry);
  }
  if (sets.length === 0) console.error('Piece-set manifest has no valid entries; using built-in pieces');
  return sets;
}

function validateSet(entry: unknown, baseUrl: string): PieceSet | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const e = entry as Record<string, unknown>;
  if (typeof e.id !== 'string' || !ID_PATTERN.test(e.id)) return null;
  if (typeof e.name !== 'string' || e.name.length === 0) return null;
  if ('stylesheet' in e && e.stylesheet !== null) return null; // only `null` (built-in) or absent
  if ('family' in e && (typeof e.family !== 'string' || !ID_PATTERN.test(e.family))) return null;
  if ('whiteAnimal' in e && !isPairAnimal(e.whiteAnimal)) return null;
  if ('library' in e && (typeof e.library !== 'string' || !ID_PATTERN.test(e.library))) return null;
  const library = typeof e.library === 'string' ? e.library : null;
  const board = e.board as Record<string, unknown> | undefined;
  const hasBoard = !!board && typeof board.light === 'string' && typeof board.dark === 'string';
  if (!hasBoard && !library) return null; // a library brings its own palette
  return {
    id: e.id,
    name: e.name,
    family: typeof e.family === 'string' ? e.family : e.id,
    whiteAnimal: isPairAnimal(e.whiteAnimal) ? e.whiteAnimal : null,
    pair: typeof e.pair === 'string' ? e.pair : '',
    board: hasBoard ? { light: board.light as string, dark: board.dark as string } : { light: '#dce6f0', dark: '#8fa3bd' },
    stylesheet: 'stylesheet' in e || library ? null : `${baseUrl}piece-sets/${e.id}/pieces.css`,
    library,
  };
}

async function loadLibrary(baseUrl: string, folder: string, seasonId: string | null, allowPlaceholders: boolean): Promise<AnimalLibrary | null> {
  const raw = await fetchJson(`${baseUrl}piece-sets/${folder}/animals.json`);
  if (raw === null || typeof raw !== 'object') {
    console.error(`Character library "${folder}" could not be loaded; its style is unavailable`);
    return null;
  }
  const r = raw as Record<string, unknown>;
  const board = r.board as Record<string, unknown> | undefined;
  if (!board || typeof board.light !== 'string' || typeof board.dark !== 'string' || !Array.isArray(r.animals)) {
    console.error(`Character library "${folder}" is malformed; its style is unavailable`);
    return null;
  }
  const animals: Animal[] = [];
  for (const entry of r.animals) {
    const animal = validateAnimal(entry);
    if (!animal) console.warn('Ignoring invalid character entry', entry);
    // Only the open season's characters join (the caller picked it from the date, the dev site or a test
    // override); stand-in artwork never reaches the public build without a test override.
    else if (animal.season === null || (animal.season === seasonId && (!animal.placeholder || allowPlaceholders))) animals.push(animal);
  }
  if (animals.length === 0) {
    console.error(`Character library "${folder}" has no valid characters; its style is unavailable`);
    return null;
  }
  return { board: { light: board.light, dark: board.dark }, animals };
}

function validateAnimal(entry: unknown): Animal | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const e = entry as Record<string, unknown>;
  if (typeof e.id !== 'string' || !ID_PATTERN.test(e.id)) return null;
  for (const key of ['name', 'za', 'sound', 'hurt']) {
    if (typeof e[key] !== 'string' || (e[key] as string).length === 0) return null;
  }
  let levels: string[] | null = null;
  if ('levels' in e) {
    if (!Array.isArray(e.levels) || e.levels.length !== 6 || !e.levels.every((l) => typeof l === 'string' && l.length > 0)) return null;
    levels = e.levels as string[];
  }
  // `seasonId` names the season in seasons.json. `season` is the earlier `{from, to}` window, kept in
  // animals.json so an installed app still on the previous shell (the service worker refreshes
  // /piece-sets/ before the shell reloads) keeps reading the file; alone it means Christmas.
  let season: string | null = null;
  if ('seasonId' in e) {
    if (typeof e.seasonId !== 'string' || !ID_PATTERN.test(e.seasonId)) return null;
    season = e.seasonId;
  } else if ('season' in e) {
    const sn = e.season as Record<string, unknown> | null;
    if (typeof sn !== 'object' || sn === null || typeof sn.from !== 'string' || typeof sn.to !== 'string') return null;
    season = LEGACY_SEASON_ID;
  }
  const placeholder = e.placeholder === true;
  return { id: e.id, name: e.name as string, za: e.za as string, sound: e.sound as string, hurt: e.hurt as string, levels, season, placeholder };
}

// ---- styling ----------------------------------------------------------------------------
function setHtmlClasses(classes: string[]): void {
  const root = document.documentElement;
  for (const c of Array.from(root.classList)) if (c.startsWith(HTML_CLASS_PREFIX)) root.classList.remove(c);
  for (const c of classes) root.classList.add(c);
}

/** Loads a character's scoped stylesheet once; the <html> classes decide what applies. */
function ensureAnimalLink(baseUrl: string, folder: string, id: string): void {
  const key = `animal:${id}`;
  if (document.head.querySelector(`link[${LINK_ATTR}="${key}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `${baseUrl}piece-sets/${folder}/${id}/pieces.css`;
  link.setAttribute(LINK_ATTR, key);
  link.addEventListener('error', () => {
    console.error(`Character stylesheet ${link.href} failed to load; that side shows the built-in pieces`);
    link.remove();
  });
  document.head.appendChild(link);
}

function removePairLinks(): void {
  for (const link of document.head.querySelectorAll<HTMLLinkElement>(`link[${LINK_ATTR}]`)) {
    if (!(link.getAttribute(LINK_ATTR) ?? '').startsWith('animal:')) link.remove();
  }
}

function applyPairStylesheet(set: PieceSet): void {
  const previous = Array.from(document.head.querySelectorAll<HTMLLinkElement>(`link[${LINK_ATTR}]`)).filter(
    (l) => !(l.getAttribute(LINK_ATTR) ?? '').startsWith('animal:'),
  );
  if (set.stylesheet === null) {
    for (const link of previous) link.remove(); // built-in styling shows through
    return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = set.stylesheet;
  link.setAttribute(LINK_ATTR, set.id);
  link.addEventListener('load', () => {
    // Swap only once the new sheet is in, so pieces never flash to "missing".
    for (const old of previous) old.remove();
  });
  link.addEventListener('error', () => {
    console.error(`Piece-set stylesheet ${set.stylesheet} failed to load; keeping previous styling`);
    link.remove();
  });
  document.head.appendChild(link);
}

// ---- storage ----------------------------------------------------------------------------
function readFamily(storage: Storage | null, families: readonly PieceFamily[]): { familyId: string | null; legacyAnimal: string | null } {
  const stored = readStoredRaw(storage, FAMILY_STORAGE_KEY);
  if (stored !== null) {
    if (families.some((f) => f.id === stored)) return { familyId: stored, legacyAnimal: null };
    console.warn(`Stored piece-set family "${stored.slice(0, 40)}" is not available; using "${families[0].id}"`);
    return { familyId: null, legacyAnimal: null };
  }
  const legacyId = readStoredRaw(storage, LEGACY_SET_STORAGE_KEY);
  if (legacyId === null) return { familyId: null, legacyAnimal: null };
  removeStored(storage, LEGACY_SET_STORAGE_KEY);
  for (const family of families) {
    const set = family.sets.find((s) => s.id === legacyId);
    if (set) {
      writeStored(storage, FAMILY_STORAGE_KEY, family.id);
      return { familyId: family.id, legacyAnimal: set.whiteAnimal };
    }
  }
  return { familyId: null, legacyAnimal: null };
}

/**
 * Fills the per-theme preferences from storage. The standard slot (`skm.animal`, `skm.opponent`)
 * stays the standard theme's; each season has its own keys (`skm.animal.season.<id>`; Christmas falls
 * back to the first switch's `skm.animal.xmas`). A seasonal character found in a standard key comes from the
 * earlier on/off switch (it was the Christmas choice): it moves to the seasonal slot unless that is
 * already set, and the standard slot falls back to its default. Unknown ids (e.g. another season's
 * character) fall back to the defaults in memory only; storage is untouched, so the pick returns
 * with its season next year.
 */
function readThemePreferences(
  storage: Storage | null,
  families: readonly PieceFamily[],
  legacyAnimal: string | null,
  seasonId: string,
  animals: Record<Theme, string>,
  opponents: Record<Theme, OpponentPreference>,
): void {
  const known = new Set<string>(PAIR_ANIMALS);
  const seasonal = new Set<string>();
  for (const f of families) {
    for (const a of f.library?.animals ?? []) {
      known.add(a.id);
      if (a.season !== null) seasonal.add(a.id);
    }
  }
  const read = (key: string, sid: string | null): string | null => {
    const v = sid === null ? readStoredRaw(storage, key) : readSeasonKey(storage, key, sid);
    if (v === null) return null;
    if (v === 'random' || known.has(v)) return v;
    console.warn(`Stored value "${v.slice(0, 40)}" in ${key} is unknown; using the default`);
    return null;
  };
  const stdAnimal = read(ANIMAL_STORAGE_KEY, null) ?? legacyAnimal;
  const seasonAnimal = read(SEASON_ANIMAL_STORAGE_KEY, seasonId);
  if (stdAnimal !== null && stdAnimal !== 'random' && !seasonal.has(stdAnimal)) animals.standard = stdAnimal;
  else if (stdAnimal !== null && seasonal.has(stdAnimal) && seasonAnimal === null) {
    animals.season = stdAnimal;
    writeStored(storage, `${SEASON_ANIMAL_STORAGE_KEY}.${seasonId}`, stdAnimal);
  }
  if (seasonAnimal !== null && (seasonAnimal === 'random' || seasonal.has(seasonAnimal))) animals.season = seasonAnimal;

  const stdOpp = read(OPPONENT_STORAGE_KEY, null);
  const seasonOpp = read(SEASON_OPPONENT_STORAGE_KEY, seasonId);
  if (stdOpp !== null && !seasonal.has(stdOpp)) opponents.standard = stdOpp;
  else if (stdOpp !== null && seasonOpp === null) {
    opponents.season = stdOpp;
    writeStored(storage, `${SEASON_OPPONENT_STORAGE_KEY}.${seasonId}`, stdOpp);
  }
  if (seasonOpp !== null && (seasonOpp === 'random' || seasonal.has(seasonOpp))) opponents.season = seasonOpp;
}

function readColor(storage: Storage | null): ColorPreference {
  const stored = readStoredRaw(storage, COLOR_STORAGE_KEY);
  if (stored === null || stored === 'random') return 'random';
  if (stored === 'w' || stored === 'b' || stored === 'two') return stored;
  console.warn(`Stored colour "${stored.slice(0, 40)}" is unknown; using "random"`);
  return 'random';
}

/** A season's stored value (`<base>.<season id>`); Christmas falls back to the first switch's keys. */
function readSeasonKey(storage: Storage | null, base: string, seasonId: string): string | null {
  const value = readStoredRaw(storage, `${base}.${seasonId}`);
  const legacy = seasonId === LEGACY_SEASON_ID ? LEGACY_CHRISTMAS_KEYS[base] : undefined;
  return value === null && legacy ? readStoredRaw(storage, legacy) : value;
}

function readStoredRaw(storage: Storage | null, key: string): string | null {
  try {
    const value = storage?.getItem(key) ?? null;
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

function writeStored(storage: Storage | null, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch (err) {
    console.warn(`Could not persist ${key}`, err);
  }
}

function removeStored(storage: Storage | null, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    // nothing to do: the legacy key simply stays behind
  }
}
