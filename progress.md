# Stockfish 19 with re-tuned levels 2026-12-31 (branch `burner/stockfish19-1231`): NOT taken, 18 stays

**Reason: `check:lessons` fails with 19, and lesson solutions must not change.** The strength can be matched (below).
The app source is unchanged; this branch adds only `scripts/match-engines.mjs`. The complete swap is commit
`ec6effa` on this branch (engine, checksums, notices, levels), undone by the next commit.

- `l1-hodnota` `good-trade` (level 1, "find the trade that pays"): 19 rates Nxd5 +775 and Kf2 +730 at depth 18, inside
  the required 50 cp gap; 18 sees +845 against +607. It is the first search of the check, so the result repeats exactly.
  The full-size Stockfish 19 also sees less than 50 cp between the best and the next move (680 / 652): White is winning
  anyway and 19 rates such positions closer together. The solution itself is right.
- `l6-korespondujici-pole` `kb1` failed when the check ran in 8 parallel parts. From an empty hash 19 solves it (Kb1 +688,
  others 0 at depth 24), so this depends on what was searched before: the checker does not clear the hash between positions.
- Coverage: 6 of 8 parts of the engine-checked positions finished (about three quarters), these are their only two errors;
  parts 5 and 6 and the unsplit run were stopped after 6:00, so more errors are possible.
- Players would not notice either: the app compares moves with the stored solutions, the engine is used only in the check.

**To take 19 later (owner / next batch):** allow a smaller `marginCp` for `good-trade` in `src/lessons/level1.ts` and send
`ucinewgame` before each position in `check-lessons.mjs`, then re-apply `ec6effa` and run `check:lessons`
to the end (over 2 hours on a busy PC; it had not finished).

## Strength: 19 can be matched to 18

Score of 19 against 18 with the old numbers (wins + ½ draws, ± 95 %), openings not used for tuning:

| Level | old numbers (before) | games | new numbers (after) | games | setting old → new |
|---|---|---|---|---|---|
| 1 | 73.8 ± 1.7 % | 2000 | **50.0 ± 1.4 %** | 4000 | best 8 within 250 cp → best 10 within 310 cp |
| 2 | 63.5 ± 1.8 % | 2000 | **45.9 ± 0.9 %** | 8000 | best 5 within 120 cp → best 6 within 170 cp |
| 3 | 56.0 ± 2.1 % | 2000 | **52.1 ± 1.4 %** | 4000 | skill 0 depth 2 → skill 1 depth 1, MultiPV 5 |
| 4 | 59.3 ± 2.8 % | 1000 | **47.3 ± 1.9 %** | 2000 | skill 1 depth 3 → skill 4 depth 1 |
| 5 | 59.5 ± 2.7 % | 1000 | **51.6 ± 2.0 %** | 2000 | skill 3 depth 4 → 3 |
| 6 | 58.5 ± 2.7 % | 1000 | **49.5 ± 1.9 %** | 2000 | skill 6 depth 6 → 5 |

Each level against the one below, 19 with the new numbers: 2–1 86.3 %, **3–2 49.7 ± 1.4 % (4000 games)**, 4–3 70.4 %,
5–4 83.7 %, 6–5 83.5 % (1000 each, ± 2.5 or less).

- **Level 3 does not beat level 2; they are equal.** This is older than the engine change: with 18 level 3 *loses* to
  level 2 (43.9 ± 3.5 %, 600 games, tuning openings; the review got 46.3 ± 4.4 % and, with its own script, 47.0 ± 4.6 %). Keeping both within 45–55 % of 18 leaves no room for a clear
  step: even at the edges of that range level 3 scored only 50.5 ± 1.6 %. A real step needs a weaker level 2 or a
  stronger level 3 than children play today, an owner decision.
- **The first verification rejected level 3** (skill 0 depth 1: 55.2 ± 1.5 %, 4000 games). It was tuned again on the
  tuning openings and verified on fresh ones. Level 2 kept its numbers: 45.1 ± 1.3 % in the first verification,
  46.8 ± 1.3 % in the second (the table joins them). Levels 1, 4, 5, 6 passed the first time.
- **Campaign** (interpolated between levels, code unchanged; 600–1000 games per point, tuning openings except where
  noted; points 1.3–2.8 measured with nearly the final numbers): points 1.3–2.5 score 44–49 %; 2.76 only 24.5 % (18 had
  a spike there, stronger than level 3); 3.06 56.5 % and **3.35 66.3 %** (verification openings), so that ninth opponent
  is harder than before; 3.65 44.9 %, 4.53 52.5 %; 4.82–5.7 49–53 %.
- **Move quality** (about 1300 positions per level, judged by the full Stockfish 18 at depth 11), centipawn loss new / old:
  107/105, 85/78, 83/84, 76/75, 63/64, 46/46; blunders ≥ 200 cp 16.0/15.8, 11.6/10.1, 10.3/10.1, 9.6/8.9, 6.9/6.1, 3.2/2.7 %.
- With move feedback on (off by default; its analysis shares the hash with the opponent; approximate, the script runs one of the app's two analyses): level 1 43.8 ± 3.8 %, level 2 35.5 ± 3.3 % (600 games each), so 19 would be easier than today there.
- Reproduce: `scripts/match-engines.mjs` (header explains it). It reads the levels from `src/difficulty.ts`, so the "new numbers" column needs a checkout of `ec6effa` or `--try` per level (level 3 with `"multiPv":5`). Openings and top-N draws are seeded; the engine seeds its own
  Skill Level choice by the clock, so levels 3–6 vary slightly between runs.
- With the swap in place (before undoing it) `check:endgames` (81 positions), `test:lessons` 188, `test:seasons` 328,
  `test:saved-game` 8, `test:ui` 34 + 5 and `test:offline` passed. An installed copy with 18 in its cache also moved to 19 through
  the update banner, dropped the old engine files and played offline (throwaway script).
- Not verified: real phones, Safari, children playing; first-move time was not measured again.

# Read-aloud clips for mini-game results 2026-12-31 (uploaded and deployed 2026-12-31, edd9d32, Pages 4f7508d; 502 live files match, no console errors)

- `scripts/mini-sim.mjs` `miniFeedback` plays 3000 seeded games per mini step through the runner; `build.mjs` and the clip test use it.
- 6 new texts (12 files) in `src/lessons/audio-manifest.json`; no old entry changed. `r2-upload.mjs --dry-run`: exactly these 12 files missing on R2.
- Review fix: the lesson panel skipped `info` messages, so the pawns' pass was never read. It reads them now; the step text that returns after the child's next move is not auto-read again. UI test `read-aloud: the pawns' pass…`.
- Fixed (older than this branch): a tap on the board while the mini-game opponent thought cancelled its reply and the game hung; `dispatch` now cancels it only when the input changed something. UI test `mini-game: a tap…`.
- Not reachable with today's lessons, so not recorded: the default winning messages (every mini step has `success`), a queen-game draw (the queen always has a move), „Pěšec ti vzal …“ for another piece than the queen.
- test:lessons 189, test:ui 36 + 5, test:offline green. Clips measured, not listened to.

# Read-aloud clips for wrong answers in ordinary lessons 2026-12-31 (branch `burner/lekce-hlasky-1231`, clips on R2, deployed 2026-12-31)

- `scripts/lesson-audio/build.mjs` now plays every offered move through the runner in all lessons, not only level tests (texts are cached per lesson; a full run takes several minutes). `scripts/test-lesson-runner.mjs` checks the clips of all lessons (failed before: 703 of 1648 messages silent).
- 42 new texts (84 files, 1.43 MB) in `src/lessons/audio-manifest.json`; no old entry changed or removed. `r2-upload.mjs --dry-run`: exactly these 84 files missing on R2.
- Independent review: no MUST. 84 files uploaded, all return 200; test:lessons 188, test:ui 34 + 5, test:offline green. Clips measured, not listened to.
- Still silent (not part of this change): the mini-game result messages composed in `runner.ts` (`finishMini`, `onMiniReply`).

# Dependency updates 2026-12-30 (branch `deps-1230`, Dependabot PRs 8, 9, 10)

| Group | Versions | Result |
|---|---|---|
| scripts | zstandard 0.25.0 → 0.26.0 | taken |
| relay (`worker/`) | typescript 5.9.3 → 7.1.2, @cloudflare/workers-types 5.20261217.1 → 5.20261223.1 | taken |
| app | chessground 10.1.1 → 10.5.0, vite 8.3.8 → 8.4.6, playwright-core 1.63.0 → 1.66.1, typescript 7.0.2 → 7.1.2 | vite, typescript, playwright-core taken; **chessground stays 10.1.1** |
| app | stockfish 18.0.8 → 19.0.2 | **not taken, 18 stays** |

**chessground 10.5.0:** `svgContainer` in `dist/wrap.js` sets `style="color-scheme:light only"` on the SVG
layers; our CSP (`style-src 'self'`) blocks it and logs console errors (28 UI smoke tests failed). The
attribute is absent in 10.2.0 and present from 10.3.0 (checked 10.2.0, 10.3.0, 10.4.2, 10.5.0). Not fixed by
loosening the CSP. 10.2.0 would pass the CSP but was not tested; nothing in it is needed. Next Dependabot
round: check again.

## Stockfish 18 → 19, before and after (lite single-threaded build)

| | 18.0.8 (stays) | 19.0.2 |
|---|---|---|
| `.wasm` raw / gzip | 7,295,411 / 5,614,832 B | 1,845,971 / 1,194,737 B |
| `.js` raw / gzip | 21,429 / 8,250 B | 28,360 / 11,439 B |
| first move, cold, localhost (headless Edge, median of 7) | 454 ms | 290 ms |
| first move, cold, 4 Mbit/s (median of 3) | 11.6 s | 2.7 s |
| level 1: centipawn loss / blunders ≥200 cp | 92 / 12.3 % | 74 / 9.5 % |
| level 2 | 65 / 5.8 % | 50 / 5.0 % |
| level 3 | 75 / 9.0 % | 67 / 8.0 % |
| level 4 | 65 / 6.5 % | 61 / 7.3 % |
| level 5 | 57 / 4.3 % | 54 / 4.8 % |
| level 6 | 50 / 4.0 % | 41 / 1.8 % |
| level 7 (120 positions) | 21 / 0 % | 17 / 0 % |
| licence | GPL-3.0, net by linrock | GPL-3.0 (`Copying.txt` identical), other net (sscg13) |

Score of 19 against 18 at the same level settings (wins + ½ draws): level 1 **70.6 %**, level 2 **62.9 %**
(400 games each), 3: 52.5 %, 4: 59.1 % (400), 5: 58.3 %, 6: 59.5 % (200). Level 7 head-to-head not measured
(the run hit its 15-minute limit).

**Decision: keep 18.** 19 is smaller and starts faster, but with the same `src/difficulty.ts` settings it
plays clearly stronger on level 1, the one the youngest children use (level 2 also gains, within noise of 4 and 6). Licence is not a reason.
Revisit only together with a re-tuning of levels 1 and 2 (done 2026-12-31, see the top of this file: 18 still stays).

Method: positions / openings from seeded random-and-greedy play, quality judged by the full single-threaded
Stockfish 18 at depth 11, the app's level table and top-N choice re-implemented in a throwaway Node script
(not committed). A crude beginner model loses about 94–100 % of games to both engines at every level, so it
does not discriminate (on levels 1 and 2 it even lost slightly less to 19: 190 and 188 of 200 against 196 and
194). The extra strength is therefore shown only between the engines and in move quality, not against a weak
player. An independent re-run with a better random generator gave 71.1 % and 63.7 % for levels 1 and 2. Not measured: real phones, Safari, children playing.

---


# Progress — batch 2026-09-28 (owner: "1, 2, 3, 4 pojďme") — DONE

All four items merged to main and deployed to production 2026-09-28 (~21:45):
main 58f09df, Pages commit 2acf936, bundle index-BeC7_B7P.js. Verified live: SW registers,
manifest, read-aloud audio fetch+decode from R2 under prod CSP/CORS, no console errors.

| # | Item | Merge |
|---|------|-------|
| 1 | PWA (hand-written SW; caches shell / engine / runtime; update banner reloads own tab only) | a90ad38 |
| 2 | Sova čte nahlas — audio L1–5 (1226 texts, 79 MB) on R2 `lesson-audio/`, bundled manifest, CORS | f577566 (squash) + 58f09df |
| 3 | L6 lessons (14) + review fixes + masculine-form lint; l3-ctverec text | eb23bdd |
| 4 | Promotion dialog keeps pawn; undo disabled at engine's ply 0 | 2717def |

Owner decisions: UCI_Elo PARKED (BACKLOG, 7428ee6). Checks on main: check:lessons 85/570 0 errors,
test:lessons 186, test:ui 17.

## Open / follow-ups
- L6 has no read-aloud audio (owner asked for 2–5): `node scripts/lesson-audio/build.mjs --levels 6` + `node scripts/r2-upload.mjs`.
- Audio manifest (120 KB) in the main bundle (+~50 KB gzip) → lazy chunk or hash-set.
- One unreproduced "🔊 did nothing once" during agent testing.
- Not verified: install on real Android/iOS, Safari audio, L6 by a strong player (lessons 3–8).

- 2026-10-21 social audit 12.–25. 10.: weeks 12–18 published on FB/IG/YT (verified), 19–25 empty, no prepared content; nothing published this run. See assets/social/audit-2026-10-21.md.
- 2026-10-21 social queue 22. 10.-7. 11. (8 posts, FB/IG/YT Shorts) in assets/social/tyden-2026-10-19, -10-26, -11-02; reviewed (4 Opus + re-check); awaiting owner yes per week (SCHVALENI-2026-10-22.md). Routine proposal RUTINA-NAVRH.md, not created. Builders: scripts/social/.
- 2026-11-12 audit fixes deployed to production (~21:00): main bf75b99, Pages commit 011b7ac, bundle index-b24c0Wm9.js. Licence notices (Stockfish / stockfish.js copyright holders, Corresponding Source), footer (c) line and AI picture / computer voice label, privacy page additions (offline cache, analytics retention, feedback form, processing outside the EU), security.txt now live (200), vite 8.3.8 / wrangler / Pillow 13.0.0 (npm audit 0). test:lessons 186, test:ui 17 pass; independent review applied. Worker not redeployed. Left open: per-IP limit in the Worker (audit S5); contact e-mail on the privacy page.

## 2026-12-19 offline play incl. read-aloud audio (branch `offline-audio`, NOT merged, NOT deployed)
- **What changed.** `scripts/sw-template.js` + `scripts/build-sw.mjs`: R2 read-aloud clips are cached by the SW (cache-first, own cache `skm-audio-<hash of the clip list>` so a deploy does not re-download them; on a list change surviving clips are carried over in `activate`, old cache deleted); Range requests answered 206/416 from the cached body; only CORS 200s stored; lookups `ignoreVary` (R2/vite send `Vary: Origin` - without it cached files missed offline); install warms (non-fatally) the files a first visit loads before the SW controls the page (engine .wasm, splash, owl, sounds, puzzles, default pieces); resumable "offline pack" download (all piece sets + engine + every clip in the decodable format) via `OFFLINE_STATUS`/`OFFLINE_DOWNLOAD` messages; an outgoing (redundant) SW stops its run. Clip list derived at build time from `src/lessons/audio-manifest.json` via the shared `src/lessons/audio-urls.ts` (also used by `voice.ts`). `src/offline.ts`: ⚙ Nastavení button "Stáhnout čtení nahlas pro offline (asi N MB)" with progress/done/error states, automatic start in the home-screen app (display-mode standalone / `navigator.standalone`), auto-resume once asked (`skm.offline`), `navigator.storage.persist()`, watchdog re-asks a SW the browser stopped. `voice.ts` remembers the decodable format (`skm.voiceFormat`) and tries it first. CSP unchanged (page already had `connect-src https://videa.zvirecisachy.cz`). Security note: docs/security-review.md 2026-12-19.
- **Tests.** `npm run build:pages && npm run test:offline` passes (new, no internet: R2 answered by fixtures; fresh context, download, offline reload boots, engine answers, lesson opens, 🔊 served by SW, Range 206/suffix/416, lesson progress survives offline reload; 5/5 green after review fixes). `npm run test:ui` 17 passed, `npm run test:lessons` 186 passed.
- **Review** (independent Opus): fixed watchdog not started for a run seen after reload (button could hang on "Stahuji…"), flaky test (random side), two runs racing after "Obnovit" (redundant SW stops, page ignores non-controller messages), stale .wasm via HTTP cache (`cache: 'no-cache'` for warm/pack), no timeout on the format probe (15 s). Left: first status line assumes m4a until the format is known (cosmetic); carry-over in `activate` is sequential (only when the clip list changes).
- **NOT verified:** a real iPhone (iOS Safari tab and home-screen app: AAC decode path, storage quota, SW lifetime during a 50-70 MB download, airplane mode); WebKit in general (tests run in Chromium/Edge only, where the fixture decodes as "ogg"). In a Safari tab (not home screen) ITP can evict caches/SW after 7 days without a visit. The home-screen app downloads ~70 MB automatically, also over mobile data. Privacy page (`public/soukromi.html`) does not mention the explicit download yet - owner's text decision.
- **R2 CORS:** no change needed (fetches come from the site origin, already allowed for GET/HEAD).
- **Deploy:** origin/main 56e382a (live) merged in, conflicts resolved (package.json scripts, progress); test:offline, test:saved-game 8, test:ui 25 + 5, test:lessons 186 green. Stopped by the tool's auto-mode check (decision queue R-20261219-offlinehry). On yes, from this worktree (the main checkout is on a social branch): `npm run build:pages && npm run test:offline`, `node scripts/publish-pages.mjs C:\Users\jirin\sach-kvak-mek-web`, `node scripts/push-pages.mjs C:\Users\jirin\sach-kvak-mek-web "offline play incl. read-aloud audio"`, `git push origin offline-audio:main` (fast-forward); all three games at once: `C:/Users/jirin/AppData/Roaming/Claude/side-session-notes/local_dd35d7f3-69b0-4745-b964-a776495a8618/deploy-offline-2026-12-19.ps1`.
- 2026-11-22: Christmas characters deployed to production on the owner's yes (season moved to 1 Dec - 6 Jan): main 118bee7, Pages 875c680. Verified with a mocked browser date: 22 and 30 Nov ordinary animals only, 1 Dec the Vánoce switch and 10 seasonal characters, no console errors.
- 2026-11-26 IDEA-79 seasons + Masopust on branch `claude/seasons-masopust-1ee161` (from main 69607e7, NOT deployed, NOT merged). Season table `public/piece-sets/seasons.json` (rules MM-DD / easter±N / ashwed±N, src/seasons.ts), one switch named after the open season, per-season storage keys `skm.season.<id>`, `skm.animal.season.<id>`, `skm.opponent.season.<id>` (Christmas falls back to skm.christmas / skm.animal.xmas / skm.opponent.xmas), board class `skm-board-<id>`. Test override `?datum=RRRR-MM-DD` / `?sezona=<id>` (tab only, red strip, choices kept in sessionStorage; `?datum=&sezona=` clears). Dev site without override previews the open or next season (Dec: Christmas, from 7 Jan: Masopust). Masopust 2027 = 26. 1.-9. 2.: 5 characters (koblizci, medvedi, kominici, kobyly, sasci) with PLACEHOLDER art (scripts/make-placeholder-animals.py, `"placeholder": true` hides them on the public build without an override), violet board, owl greetings in the piece-drop announcement, note under the switch, CSS confetti on a seasonal win. animals.json keeps the old `season` window object next to `seasonId` so a PWA on the previous shell keeps reading it. Tests: test:seasons (328 checks incl. Easter/Ash Wednesday 2026-2030, no overlap 1900-2099), test:ui green. Reviewed by an Opus subagent, findings fixed. Screenshots: scripts/shots-seasons.mjs.
  - 2026-11-26 later: real art for all 5 (owner yes, A-20261126-zvireci-sachy-masopust-nakreslit-pet-pos), ChatGPT sheets in assets/source/animals/, cut by extract-animals.py, placeholders removed (commit eef27ff). Masopust now opens by date on production too (26. 1.-9. 2. 2027). Tests green (test:seasons 328, test:ui 21+5). Opus art review: no blocker. Open polish (regenerate only the dark row in ChatGPT, then extract-animals.py <id> and the shots): sasci dark collar is purple like the dark squares -> near-black/red; kominici and sasci dark officers differ from light only by the jacket -> tint the dark headgear (black mitre etc.); koblizci dark face on chocolate glaze reads as a brown human face at 40 px -> put the face on the golden dough with only a chocolate cap. Not done tonight: Edge was closed (owner playing, no heavy work before 00:00).
  - 2026-11-27: polish done (owner: act, don't ask). sasci, kominici and koblizci regenerated as whole sheets in ChatGPT: black/red jester collar, dark headgear for black pieces, doughnut face on golden dough with chocolate cap only. Extracted, contact sheet updated, tests green, independent Opus review: no blocker (optional nit: black koblizci queen/king crowns still bright gold). Commit bfbf3e8. Merge + deploy by 26. 1. 2027 stays with MASTER.

- 2026-12-19 resume a game after the page was closed (localStorage `skm.savedGame`, dialog Pokračovat / Nová hra), deployed to production on the owner's word ("nasaď hned"). Ported onto main (the first branch was cut from the older social branch, without the Christmas characters); the save also keeps the player's character (random in the Christmas theme). test:ui 25 + 5, test:saved-game 8, test:lessons 186. Friend-character changes are NOT included (see the deploy warning on the social branch).
- 2026-12-28 seasons + Masopust deployed to production (~00:15): main 922fb3b, Pages 7f6cd5f, bundle index-D_Dv9Yc_.js. Opens by itself on 26 Jan 2027, gone on 10 Feb. Verified live: HTTP 200, today (Christmas) pixel-identical except the pulsing button and the version stamp, `?datum=2027-01-26` on, `?datum=2027-02-10` off, no console errors. Before the deploy an independent Opus review found eye whites and sugar cut out as background in koblizci (also kominici, kobyly Q, sasci R): re-extracted from the painted sheets. Test date mode writes nothing to stored data. Tests: test:ui 34 + 5, test:seasons 328, test:saved-game 8, test:lessons 186, test:offline.
  - Left open (nits): a tiny white scrap between hair and sceptre on the sasci and kominici kings; on a test date the own-pieces dialog still says the set is saved; a page left open in a campaign may reload when the season turns (stored progress stays).
  - Next season: Easter (28 Feb - 29 Mar 2027) on branch `seasons-velikonoce`, mechanics, texts and tests done (test:ui 35, test:seasons 637), PLACEHOLDER art. Missing: five painted sheets 1774x887 (kraslice, zajicci, kuratka, beranci, pomlazky), brief in docs/sezona-velikonoce.md on that branch. Do not deploy before the art is in.
