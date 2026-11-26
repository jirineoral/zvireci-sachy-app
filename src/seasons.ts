/**
 * Seasons (IDEA-79): one table of yearly windows as data (`public/piece-sets/seasons.json`),
 * a few pure date helpers and the test override. Standard content is always there; a
 * season adds its characters, board palette and owl lines only inside its window.
 *
 * Window rules: "MM-DD" (a fixed day), "easter±N" (days from Easter Sunday) or "ashwed±N"
 * (days from Ash Wednesday, always easter-46). A window whose end comes before its start in
 * the calendar ("12-01" .. "01-06") wraps over the new year. Both days are included.
 *
 * Dates are the device's local days (getFullYear/getMonth/getDate only, no Intl/Temporal:
 * iOS Safari). Pure module: no DOM, no storage except the explicit override helpers.
 */

export interface SeasonDef {
  /** Folder-safe id ("vanoce", "masopust"); animals.json refers to it as `"season": "<id>"`. */
  id: string;
  /** Name on the switch ("Masopust"). */
  name: string;
  /** Emoji before the name on the switch (decorative, hidden from screen readers). */
  emoji: string;
  /** Window rules, both days included. */
  from: string;
  to: string;
  /** Owl lines shown under the matchup when a game starts in the seasonal theme (may be empty). */
  greetings: string[];
  /** A short line under the switch while the season is on (null = none). */
  note: string | null;
  /** CSS confetti after a won game in the seasonal theme. */
  confetti: boolean;
}

/** A local calendar day. */
export interface Day {
  y: number;
  m: number; // 1..12
  d: number;
}

const ID = /^[a-z0-9-]+$/;
const FIXED = /^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const RELATIVE = /^(easter|ashwed)(?:([+-])(\d{1,3}))?$/;

/** Easter Sunday of a Gregorian year (Meeus/Jones/Butcher). */
export function easterSunday(year: number): Day {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { y: year, m: month, d: day };
}

/** Ash Wednesday: 46 days before Easter Sunday. */
export function ashWednesday(year: number): Day {
  return addDays(easterSunday(year), -46);
}

export function addDays(day: Day, n: number): Day {
  const t = new Date(day.y, day.m - 1, day.d + n); // local; Date normalises month/year overflow
  return { y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() };
}

export function dayOf(date: Date): Day {
  return { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() };
}

/** Sortable number of a day (20270209). */
export function dayKey(day: Day): number {
  return day.y * 10000 + day.m * 100 + day.d;
}

export function isRule(rule: unknown): rule is string {
  return typeof rule === 'string' && (FIXED.test(rule) || RELATIVE.test(rule));
}

/** The day a rule falls on in a given year. Throws on an invalid rule (validate with `isRule`). */
export function ruleDay(rule: string, year: number): Day {
  if (FIXED.test(rule)) {
    const [m, d] = rule.split('-').map(Number);
    return addDays({ y: year, m, d: 1 }, d - 1); // "02-29" in a common year lands on 1 March
  }
  const r = RELATIVE.exec(rule);
  if (!r) throw new Error(`Invalid season rule "${rule}"`);
  const base = r[1] === 'easter' ? easterSunday(year) : ashWednesday(year);
  const n = r[3] ? Number(r[3]) * (r[2] === '-' ? -1 : 1) : 0;
  return addDays(base, n);
}

/** The window that starts in `year` (its end may fall in the next year). */
export function seasonWindow(season: Pick<SeasonDef, 'from' | 'to'>, year: number): { start: Day; end: Day } {
  const start = ruleDay(season.from, year);
  let end = ruleDay(season.to, year);
  if (dayKey(end) < dayKey(start)) end = ruleDay(season.to, year + 1); // wraps over the new year
  return { start, end };
}

/** True when the local day of `date` lies inside the season's window (both ends included). */
export function inSeason(season: Pick<SeasonDef, 'from' | 'to'>, date: Date): boolean {
  const today = dayKey(dayOf(date));
  for (const year of [date.getFullYear() - 1, date.getFullYear()]) {
    const w = seasonWindow(season, year);
    if (today >= dayKey(w.start) && today <= dayKey(w.end)) return true;
  }
  return false;
}

/** The season open on `date` (windows never overlap; the first match wins if they ever do). */
export function activeSeason(seasons: readonly SeasonDef[], date: Date): SeasonDef | null {
  return seasons.find((s) => inSeason(s, date)) ?? null;
}

/** The season open on `date`, else the one whose window starts next (dev-site previews). */
export function currentOrNextSeason(seasons: readonly SeasonDef[], date: Date): SeasonDef | null {
  const open = activeSeason(seasons, date);
  if (open) return open;
  const today = dayKey(dayOf(date));
  let best: { s: SeasonDef; key: number } | null = null;
  for (const s of seasons) {
    for (const year of [date.getFullYear(), date.getFullYear() + 1]) {
      const key = dayKey(seasonWindow(s, year).start);
      if (key > today && (best === null || key < best.key)) best = { s, key };
    }
  }
  return best?.s ?? null;
}

/** Validates the season table; invalid entries are dropped with a warning. */
export function parseSeasons(raw: unknown): SeasonDef[] {
  const list = typeof raw === 'object' && raw !== null && Array.isArray((raw as { seasons?: unknown }).seasons) ? (raw as { seasons: unknown[] }).seasons : null;
  if (!list) {
    console.error('Season table is malformed; no seasonal content');
    return [];
  }
  const out: SeasonDef[] = [];
  for (const entry of list) {
    const e = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
    const greetings = Array.isArray(e.greetings) ? e.greetings.filter((g): g is string => typeof g === 'string' && g.length > 0) : [];
    if (typeof e.id !== 'string' || !ID.test(e.id) || typeof e.name !== 'string' || e.name.length === 0 || !isRule(e.from) || !isRule(e.to) || out.some((s) => s.id === e.id)) {
      console.warn('Ignoring invalid season entry', entry);
      continue;
    }
    out.push({
      id: e.id,
      name: e.name,
      emoji: typeof e.emoji === 'string' ? e.emoji : '',
      from: e.from,
      to: e.to,
      greetings,
      note: typeof e.note === 'string' && e.note.length > 0 ? e.note : null,
      confetti: e.confetti === true,
    });
  }
  return out;
}

// ---- test override ---------------------------------------------------------------------

/**
 * `?datum=RRRR-MM-DD` pretends today is that day; `?sezona=<id>` opens that season whatever
 * the date. Read once from the URL and kept in sessionStorage (one tab only); while it is
 * active the app keeps character choices in the tab too (main.ts `tabOnlyStorage`), so the
 * family's stored game is untouched. An empty value (`?datum=` / `?sezona=`) clears it.
 */
export interface SeasonOverride {
  date: Day | null;
  season: string | null;
}

export const OVERRIDE_STORAGE_KEY = 'skm.testSeason';
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseIsoDay(value: string): Day | null {
  const r = ISO_DAY.exec(value);
  if (!r) return null;
  const day = { y: Number(r[1]), m: Number(r[2]), d: Number(r[3]) };
  const check = addDays(day, 0);
  return dayKey(check) === dayKey(day) ? day : null; // rejects 2027-02-30
}

export function readSeasonOverride(search: string, session: Storage | null): SeasonOverride {
  const params = new URLSearchParams(search);
  let stored: SeasonOverride = { date: null, season: null };
  try {
    const raw = session?.getItem(OVERRIDE_STORAGE_KEY);
    if (raw) {
      const o = JSON.parse(raw) as { date?: unknown; season?: unknown };
      stored = {
        date: typeof o.date === 'string' ? parseIsoDay(o.date) : null,
        season: typeof o.season === 'string' && ID.test(o.season) ? o.season : null,
      };
    }
  } catch {
    // unreadable storage or JSON: no stored override
  }
  const next: SeasonOverride = { ...stored };
  if (params.has('datum')) {
    const raw = params.get('datum') ?? '';
    next.date = parseIsoDay(raw);
    if (raw !== '' && next.date === null) console.warn(`?datum=${raw.slice(0, 20)} is not a date (RRRR-MM-DD); test date cleared`);
  }
  if (params.has('sezona')) {
    const s = params.get('sezona') ?? '';
    next.season = ID.test(s) ? s : null;
  }
  if (params.has('datum') || params.has('sezona')) {
    try {
      if (next.date === null && next.season === null) session?.removeItem(OVERRIDE_STORAGE_KEY);
      else session?.setItem(OVERRIDE_STORAGE_KEY, JSON.stringify({ date: next.date ? isoDay(next.date) : null, season: next.season }));
    } catch {
      // private mode: the override holds for this page load only
    }
  }
  return next;
}

export function isoDay(day: Day): string {
  return `${day.y}-${String(day.m).padStart(2, '0')}-${String(day.d).padStart(2, '0')}`;
}

/**
 * The season to offer now. A forced season (`?sezona=`) wins when it exists; otherwise the
 * (possibly overridden) date decides. The dev site without an override previews the season
 * open now or the next one, so only one season's characters are ever mixed in.
 */
export function pickSeason(seasons: readonly SeasonDef[], now: Date, override: SeasonOverride, devSite: boolean): SeasonDef | null {
  if (override.season !== null) {
    const forced = seasons.find((s) => s.id === override.season);
    if (forced) return forced;
  }
  const date = override.date ? new Date(override.date.y, override.date.m - 1, override.date.d) : now;
  if (devSite && override.date === null && override.season === null) return currentOrNextSeason(seasons, date);
  return activeSeason(seasons, date);
}

export function overrideLabel(override: SeasonOverride): string | null {
  const parts: string[] = [];
  if (override.date) parts.push(`TESTOVACÍ DATUM ${isoDay(override.date)}`);
  if (override.season) parts.push(`TESTOVACÍ SEZÓNA ${override.season}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}
