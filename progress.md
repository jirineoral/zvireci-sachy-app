# Engine given up on a slow network, 2027-01-02 (branch `burner/engine-pomala-sit`): committed, NOT deployed

- **Cause:** `precheckWasm` (`src/engine.ts`) treated a HEAD request with no answer in 5 s as "engine unavailable", also
  with the engine already cached, although the load itself has 90 s.
- **Fix:** after 5 s the app stops waiting for the HEAD and goes on to the normal load (the service worker serves a cached
  `.wasm` first). The request goes on: a late 404, HTML fallback, wrong size or network failure still ends the load at once.
- **Found in review:** the live site sends the `.wasm` gzipped, so the offline check compared the compressed length and
  refused the cached engine. A cached answer with `content-encoding` is no longer size-checked.
- **Tests** (`scripts/test-ui.mjs`): HEAD held with and without cache, 404, offline, a cached gzipped answer, a 404 arriving after 8 s. The
  cache test needs `sw.js`, so `test:ui` now runs `build-sw` too. `test:ui` 48 + 5, `test:offline` and `build` passed.
- **Known trade-off:** a HEAD that is never answered while the file cannot be loaded either (a hanging network with nothing
  cached) is reported after about 95 s, not after 5 s. Not tried on a real phone or a real slow network.

# Flaky read-aloud UI test "the pawns' pass is read", 2027-01-01 (branch `burner/hlas-pesci-0101`): test only, nothing to deploy

**The 30 s timeout was a bug of the test, not of the game.** In the mini-game the opponent answers after 550 ms
(`MINI_REPLY_MS`). The test moved and only then started waiting for "soupeř táhne". With more than 550 ms between the two,
the turn was already over and the wait could never succeed. Nothing in the game waits for a frame or for sound there.

- **Reproduced with held frames:** the GPU process of the test's own headless Edge suspended for 2 s (`NtSuspendProcess`)
  around a move: 3 of 3 runs of the old test fail with `page.waitForFunction: Timeout 30000ms exceeded`. The same with 700 ms
  put between the move and the wait (1 of 1). The one original failure kept no numbers, so that it was this line is inferred.
- **Also found, same test:** it gave a clip request 300 ms to reach the test. With requests answered 600 ms late it failed
  with "the pass was read 0 times".
- **Fix** (`scripts/test-ui.mjs`): the opponent's reply is held and released by the test (`holdReplies`, as the mini-game
  test does). Readings are counted in the page, where `speak()` calls `fetch` synchronously; clip requests are aborted, and
  🔊 is pressed only after the previous load has ended (a press during a load shares it and asks for nothing). No fixed waits.
- **Second change** (`scripts/ui-harness.mjs`): headless Edge runs with `--disable-audio-output`. Repeated under load, the
  fixed test failed 3 times in 39 runs on the browser's "AudioContext encountered an error from the audio device"
  (a page error), and once on a 30 s `page.click` timeout on "Lekce" (cause not traced). With the flag neither came back
  in 80 runs. `UI_HEADED=1` keeps the sound.
- **Checked:** the fixed test passes with frames held 2 s at every step (3 of 3), with 700 ms after each move and with clip
  answers 1.5 s late. It still fails when the game reads the task again, does not read the pass by itself, 🔊 does nothing
  or the opponent never answers. `npm run test:ui` 42 + 5 passed. Under load (24 busy threads): 20 of 20 runs in a row
  passed in one process (2.7 to 44 s each). The tests were built and run in this worktree only; no live site check.
- **Open, not changed:** under the heaviest load (3 test processes + 24 threads) 2 of 60 runs failed because the app gave up
  on the engine: `Engine wasm pre-check timed out after 5000 ms` (`PRECHECK_TIMEOUT_MS` in `src/engine.ts`). That is the
  app's own limit and any UI test can hit it; whether 5 s is enough on a slow phone connection was not examined.
  Edge also still takes long to exit after a run on a loaded PC.

# Flaky phone UI test "board in view after start", 2027-01-01 (branch `burner/test-telefon-0101`): test only, nothing to deploy

**"new user, phone 375×812" ("board not in view") was a bug of the test, not of the game.** The app asks for a smooth scroll
right after ▶ Hrát. A smooth scroll moves only while the browser produces frames, and the test gave it a fixed 2 s
(20 × 100 ms). On a busy PC the frames can stop for longer; the scroll is not lost and arrives when they resume.
The 2 s limit was tight anyway: in a freshly started browser the smooth scroll lagged 0.66 to 1.5 s (measured in review)
although the page was getting frames.

- **Reproduced with held frames:** the GPU process of the test's own headless Edge suspended for 5 s (`NtSuspendProcess` on the
  pid from CDP `SystemInfo.getProcessInfo`) just before the click. `scrollTo` was called at once, `scrollY` stayed at 476 until
  the process resumed, then reached the target in about 0.4 s. The old test fails with the same message (board top -412).
  The injection was temporary and is not committed.
- **Fix** (`scripts/test-ui.mjs`, `assertBoardInView`, used by all "board in view" checks): the helper records the position the
  app asked for and checks the board once the scroll has arrived there. The 20 s timeout only guards against a hang.
  The app has to ask within 60 frames, so a late request still fails.
- **Checked:** with frames held 5 s the fixed test passes (5 of 5 under load). With the scroll removed from `revealBoard`,
  aimed 124 px too low, or requested 5 s late, it fails. 20 of 20 runs in a row pass while the rest of the suite runs in two
  parallel processes. `npm run test:ui` 42 + 5 passed. In one of those parallel load runs "read-aloud: the pawns' pass is
  read..." timed out once (30 s); it does not use this check, passes alone and in the full run, cause not examined.
- **Not verified:** that the one original failure was stopped frames (its numbers were not kept); real phones. Other tests
  that wait a fixed time were not changed.

# Flaky mini-game UI test, ws and Pillow alerts, 2027-01-01 (branch `burner/drobnosti-testu-0101`): test and dev dependencies only, nothing to deploy

**"mini-game: a tap on the board while the opponent thinks" ("moved 6 pieces") was a bug of the test, not of the game.**
Chessground draws a new position in the next animation frame, not at once, while an earlier animation still runs. With that
frame late, the test read the "starting" position while the board still showed the previous step: 8 black pawns instead
of 3. After the reply 2 of those 8 squares were still occupied, so "6 pieces moved" (8 - 2). The game had moved exactly one pawn.

- **Reproduced with late frames** (page frames held until the position was read): 3 of 3 runs of the old test fail with that
  message, with 3 pawns on the board and one of them moved.
- **Under CPU load alone** (30 busy threads, 3 browsers) the old test failed 6 of 36 runs, in other places of the same kind:
  - 2x "a reply arrived after Krok zpět / Konec lekcí": again a position read before it was drawn. With late frames 3 of 3 fail at
    "Krok zpět"; the board then shows the 8 untouched pawns of the previous step, so no reply arrived.
  - 4x a 30 s timeout waiting for a condition; not traced. Likely the opponent's 550 ms turn was over before the test looked. A page kept
    busy for 700 ms after the move failed the old test 2 of 3 times with "the taps came too late", the new one 0 of 3.
- **Fix (`scripts/test-ui.mjs`):** the test waits until the board is drawn (pieces on squares, unmoved for 100 ms of frames) and
  checks that it starts with 3 pawns. The opponent's 550 ms timer is held by the test and released by it, so neither "the taps came
  too late" nor a fixed 1.2 s wait depends on the speed of the PC. `startLesson` waits for the right lesson's title.
- **Checks:** 40 of 40 runs under load (2 browsers, 20 runs in a row each, 24 busy threads, CPU 72-79 %); 5 of 5 with the
  frames held at the start, 3 of 3 with them held on leaving. With a tap made to drop the reply in the game code, the test fails 8 of 8.
- If `MINI_REPLY_MS` in `src/ui/lesson-panel.ts` changes, change it in the test too (it fails with "0 replies are waiting").
- Seen on the way, not fixed: under load Edge itself can take from 15 s to minutes to exit after the last test (also with an
  empty page), so a finished `test:ui` can seem to hang. Six runs of interim versions of the new test, with 24-28 busy threads and
  other tests beside them, ended in a 30 s Playwright timeout (5) or an audio device error (1). In the one with data the page
  got no frame for 10 s; the other five were not diagnosed. None of it came back in the final 40.
- **ws (worker, development only):** 8.23.1 -> 8.23.4 by `overrides` in `worker/package.json`, because miniflare pins 8.23.1.
  `npm audit`: 3 high -> 0. Typecheck, `wrangler deploy --dry-run` and a two-player game against a local `wrangler dev` passed.
  Remove the override once miniflare ships ws >= 8.23.4. Worker not deployed: ws is not part of it.
- **Pillow: stays at 13.0.0, the alert stays open.** There is still no patched version (all <= 13.0.0 are affected) and no script
  uses `ImageMath` (docs/security-review.md, 2026-12-30). Image scripts run with 13.0.0 in a clean venv: icons, two
  characters, farm set, placeholders (empty list), story, short, one lesson video. Output as committed, except the farm kings and queens:
  13.0.0 resizes them slightly differently than 12.3.0 (at most 14 of 255 per channel); the committed files were kept.
- **Tests:** `tsc --noEmit`, `test:lessons` 189, `test:seasons` 328, `test:saved-game` 8, `test:campaign`, `test:ui` 42 + 5: all
  passed. The repo has no `npm test`. `check:lessons` was stopped unfinished (lessons unchanged).
  An extra run of `test:ui` in 3 parallel shards failed once in "new user, phone 375x812": the board had not scrolled into view within
  the test's 2 s. It passed 3 of 3 alone and in the full run; cause not examined.

# Read-aloud clip list out of the main script, 2027-01-01 (branch `burner/seznam-hlasu-0101`): merged and deployed 2027-01-01, main ce4b612, Pages 8dd37fb, `index-BU2OTTWb.js`

| | before (97d7e21) | after |
|---|---|---|
| main script, raw | 688 011 B | 540 013 B |
| main script, gzip -9 | 220 097 B | 167 514 B (**-52.6 kB**) |
| main script on the wire (`vite preview`) | 221 573 B | 169 228 B |
| DOMContentLoaded, slow mobile | 3 437 ms | 3 178 ms |
| app ready (both piece-set selects filled), slow mobile | 4 951 ms (4 593-5 247) | 4 774 ms (4 380-5 127) |

Medians of 7 runs each, alternating; headless Edge, phone viewport, 1.6 Mbit/s down, 150 ms latency, CPU 4x slower,
HTTP cache and service worker off. The wire size and the times were measured on 7e2ac12, before the review fixes
(+0.3 kB raw). The list (53 kB on the wire) is fetched after that. **iPhone: not tried.**

- `audio-manifest.json` is a file in the site root (`vite.config.ts`), requested as `?v=<content hash>`, precached by the
  service worker. Fixed path on purpose: a client left open over a deploy gets the current list, not a 404.
- Loaded quietly after `load` + idle (not with „Zvuky“ off), on „Lekce“, and by the lesson panel. Until it is there the
  🔊 button is shown and a press waits; a text that turns out to have no clip keeps the button's place, invisible.
  A failed load is not remembered. Nothing else imported the list (only `src/lessons/voice.ts`).
- A 200 that is not the list (a Wi-Fi login page) is removed from Cache Storage by the page, and the worker stores
  only `application/json` for it; a server error gets the stored list.
- Known limitations, left as they are: if the 🔊 button turns invisible while it has the focus, the focus is lost; the
  list request is given up after 20 s, and a press that was waiting for it then stays silent and has to be repeated.
- A first visit downloads the list twice (page and worker precache), as it already did with the script that held it.
- Tests: `tsc --noEmit`, `test:lessons` 189, `test:seasons` 328, `test:campaign`, `test:saved-game` 8, `test:ui` 42 + 5
  (6 new), `test:offline` after `build:pages` (new: precache, update from an older version with no clip re-downloaded),
  also with `OLD_DIST` = a real build of 97d7e21: all passed.
- Live site: all 502 files of the build match (46 differ in line ends only); in headless Edge (phone viewport) the list loads
  from the site and the first press in „Věž“ starts the right clip (9.4 s), no console errors.
- Not verified: iPhone/Safari (gesture rule: `resume()` is still called synchronously in the tap, unchanged), a real
  mobile network, listening to the clip.

# Campaign: every opponent stronger than the one before, 2027-01-01 (branch `burner/kampan-propad-0101`): merged and deployed 2027-01-01, main c88fa13, Pages 4a56195, `index-CDmnmqNx.js`

The eighth to tenth opponents were weaker than the seventh, because numbers interpolated between two menu levels do not
give a strength between them. The campaign has its own table now, `CAMPAIGN` in `src/difficulty.ts` (18 rows; the first is
level 1, the last level 6). `interpolateDifficulty` and `CAMPAIGN_LEVEL_3` are gone. The menu levels, the texts and the
stored progress (`skm.campaign`: order, defeated, skipped, losses) are untouched.

**Verification:** opponent N against N−1, 1000 games each, `--mode climb --set verify --skip 30000` (openings not used for
tuning or in earlier runs). Score = wins + ½ draws, ± 95 %. Before = the old settings, 128 games each on tuning openings.

| Opponent | setting | score | before |
|---|---|---|---|
| 2 | best 9 within 269 cp | 62.3 ± 2.8 % | 60.5 ± 8.6 % |
| 3 | best 8 within 228 cp | 64.7 ± 2.6 % | 66.8 ± 7.8 % |
| 4 | best 7 within 205 cp | 59.7 ± 2.7 % | 65.2 ± 7.1 % |
| 5 | best 6 within 186 cp | 59.7 ± 2.6 % | 66.8 ± 7.9 % |
| 6 | best 6 within 160 cp | 56.4 ± 2.6 % | 62.1 ± 7.1 % |
| 7 | best 5 within 140 cp | 61.6 ± 2.6 % | 68.8 ± 5.1 % |
| 8 | best 5 within 105 cp | 57.6 ± 2.6 % | **10.5 ± 4.2 %** |
| 9 | best 4 within 90 cp | 57.3 ± 2.5 % | 55.5 ± 7.8 % |
| 10 | best 4 within 60 cp | 58.5 ± 2.4 % | 64.1 ± 7.5 % |
| 11 | best 3 within 35 cp | 58.7 ± 2.3 % | 56.3 ± 7.3 % |
| 12 | skill 2 depth 3 | 54.8 ± 2.3 % | 48.4 ± 6.7 % (same settings as 11) |
| 13 | skill 3 depth 3 | 60.0 ± 2.6 % | 80.9 ± 5.9 % |
| 14 | skill 4 depth 3 | 56.0 ± 2.8 % | 73.0 ± 8.1 % |
| 15 | skill 5 depth 4, 5 lines | 57.9 ± 2.7 % | 39.8 ± 7.8 % (same settings as 14) |
| 16 | skill 5 depth 4 | 58.0 ± 2.7 % | 71.9 ± 7.1 % |
| 17 | skill 6 depth 5, 5 lines | 58.7 ± 2.6 % | 54.7 ± 8.2 % |
| 18 | level 6 | 61.4 ± 2.5 % | 65.6 ± 7.1 % |

- All 17 lower bounds are above 50 %.
- **First third not harder:** opponents 1–3 play as before. 4, 5 and 6 are easier than before: 41.1 ± 2.7, 33.9 ± 2.5 and
  25.1 ± 2.1 % against their old selves (1000 games each, `--skip 31000`). The steps had to be spread over the whole
  campaign; 5 is the old 4, 7 the old 5, 9 the old 6 (the thinking time differs, the depth ends the search first).
- **From the eighth on the opponents are stronger than before,** as they have to be to pass the seventh. Up to the tenth nobody is
  stronger than the old seventh: the new 10 scores 40.1 ± 2.3 % against it. Tuning estimate of the change: 8th to 12th about
  +135 to +200 Elo, 13th to 17th about +35 to +110.
- Load of the PC: 14 workers, other work running. At most 0.31 % of the searches in a match reached 90 % of their
  time limit, so depth decides, not the clock. The script prints this count now.
- New in `scripts/match-engines.mjs`: `--mode climb`, `--mode pairs`, up to 18 workers. New `npm run test:campaign`.
- Tests: `tsc --noEmit`, `test:campaign` (new), `test:lessons` 189, `test:seasons` 328, `test:saved-game` 8, `check:endgames` 81,
  `test:ui` 36 + 5 and `test:offline` (after `build:pages`): all passed. The repo has no `npm test` and no lint.
  One `test:ui` run failed in "mini-game: a tap on the board while the opponent thinks" ("moved 6 pieces") while other tests ran beside it;
  cause found later the same day: the test, see the section on the flaky mini-game test. It passed 6 of 6 alone and in the next full run.
- Live site: all 501 files of the build match (46 differ in line ends only); a whole game against opponent 8 in headless Edge
  (won by mate in 16 moves, opponent 9 offered next), no console errors or warnings.
- Not verified: children playing, real phones, move feedback on (off by default).
  A campaign with another number of opponents takes the nearest row, so more than 18 would repeat some.

# Stockfish 18.0.8 → 19.0.2, levels re-tuned 2026-12-31 (branch `burner/stockfish19-1231`): TAKEN, merged and deployed 2027-01-01

**First reply on a 4 Mbit/s link, start of the page to the engine's first move: 8.3 s instead of 22.6 s** (median of 6 / 3
runs, headless Edge, throwaway server with one shared 4 Mbit/s link and gzip; engine 1.2 MB instead of 5.6 MB on the wire).
The earlier 2.7 s / 11.6 s came from a different, milder method.

## What stopped 19 in the first attempt, and the fix

- `good-trade` (level 1): White wins anyway and 19 rates the best and the second best move only 45 cp apart (775 / 730).
  `marginCp` 50 → 30 for this step; solution and text unchanged.
- `l6-korespondujici-pole` `kb1` failed only because the hash was not cleared. `check-lessons.mjs` sends `ucinewgame`
  before each position now, so a position gives the same result alone, in a full run and in a part.
- `check-lessons.mjs --part K/N` splits the check. All 6 parts: 570 steps (every step once), 0 errors, 0 warnings, 33 to 86 minutes side by side; the unsplit command was not run.

## Strength (`scripts/match-engines.mjs --set verify --skip 10000`: openings used neither for tuning nor in earlier runs)

Score = wins + ½ draws, ± 95 %.

| Level | setting | against the level below | games | against 18's same level (today) | games |
|---|---|---|---|---|---|
| 1 | best 10 within 310 cp | – | – | 49.4 ± 2.1 % | 2000 |
| 2 | best 6 within 170 cp | 86.0 ± 1.8 % | 1000 | 44.9 ± 1.9 % | 2000 |
| 3 | skill 1 depth 1 | **57.0 ± 1.3 %** | 4000 | **61.5 ± 2.0 %** | 2000 |
| 4 | skill 4 depth 1 | **63.7 ± 1.3 %** | 4000 | 48.3 ± 1.9 % | 2000 |
| 5 | skill 3 depth 3 | 83.9 ± 2.0 % | 1000 | 52.0 ± 2.0 % | 2000 |
| 6 | skill 6 depth 5 | 85.0 ± 1.9 % | 1000 | 50.0 ± 1.9 % | 2000 |

- Level 3 did not beat level 2 before (44–47 % with 18). It is stronger than today on purpose; children on level 3 will notice.
  Tuning openings: skill 1 gave 58.5 % over level 2 and lost to level 4 with 37.7 %; skill 2: 61.7 / 41.4 %; skill 3: 66.8 / 47.2 %.
  Skill 1 is the smallest step up.
- Level 3 is `DEFAULT_DIFFICULTY`, so existing players who never changed the level get the stronger one too; new players start on 1.
- Level 7 keeps its numbers (skill 20, depth 14); its strength against 18 was not measured.

**Campaign**, 18 opponents, each against the same opponent with 18 (1000 games, 8th and 9th 4000 on fresh openings, `--skip 20000`):

| 2 | 3 | 4 | 5 | 6 | 7 | **8** | **9** | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 46.4 | 44.4 | 44.9 | 45.4 | 48.6 | 27.4 | **45.5 ± 1.5** | **52.5 ± 1.4** | 43.1 | 47.8 | 49.5 | 54.8 | 48.9 | 50.1 | 53.0 | 52.3 |

- ± 2.1–3.0 for the others; opponents 1 and 18 are levels 1 and 6. The campaign has its own level 3 (`CAMPAIGN_LEVEL_3` in
  `src/difficulty.ts`: skill 0, MultiPV 5), so the stronger level 3 does not reach it. The first try (skill 1) left the ninth at 59.5 ± 1.4 %.
- The seventh is clearly easier than today: with 18 it was a spike, stronger than level 3. Left as it is.
- **Fixed 2027-01-01, see the section above. Older than 19 (review, 300–400 games each): the campaign dips after the seventh opponent**, although it promises ever stronger ones.
  With 19 the 8th scores 14.8 % against the 7th, 19.4 % against the 6th; the 10th 23.7 % against the 7th. With 18 it was worse (0.8, 22.3, 6.2 %).

## Tests and what is not verified

- `check:endgames` 81 positions, `test:lessons` 189, `test:seasons` 328, `test:saved-game` 8, `test:ui` 36 + 5, `test:offline` (after
  `build:pages`): all passed. The review moved an installed copy from 18 to 19
  through the service worker (game in progress, reopened, offline, connection lost midway): passed, the files of 18 are gone.
- With move feedback on (off by default) levels 1 and 2 were easier than today in the first attempt (43.8 / 35.5 %, 600 games); not measured again.
- Not verified: real phones, Safari, children playing, the live site. Skill Level is seeded by the clock, so levels 3–6 vary slightly between runs.
- Reproduce: header of `scripts/match-engines.mjs`; `--old` needs stockfish@18.0.8 installed outside the repo.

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
Replaced 2026-12-31: levels re-tuned and 19 taken, see the top of this file.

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

## „Zkus to lépe“ 2027-01-02 (branch `burner/zkus-to-lepe`, NOT merged, NOT deployed)
- Replay of the player's own `?` / `??` positions from the review (`src/better-move.ts`, README section).
- After the first review: analysing an already recorded game only saves it (`onGameAnalysed`), so the campaign and sounds do not count it twice and an old game gets no `mode`; on phones the task, message and buttons sit right under the board; mates longer than 3 moves count like a rook up.
- Last fix: entering or leaving the mode moves the board, so chessground gets a window `resize` (its `chessground.resize` does nothing where ResizeObserver exists; taps landed a row off).
- State: test:better-move 11, test:lessons 189, test:campaign, test:saved-game 8, test:ui 61 + 5, build:pages + test:offline green. Not tried on a real phone or on the live site.
- Next: merge and deploy (README, Publishing).
