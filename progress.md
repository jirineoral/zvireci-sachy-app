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

- 2026-11-22: Christmas characters deployed to production on the owner's yes (season moved to 1 Dec - 6 Jan): main 118bee7, Pages 875c680. Verified with a mocked browser date: 22 and 30 Nov ordinary animals only, 1 Dec the Vánoce switch and 10 seasonal characters, no console errors.
- 2026-11-26 IDEA-79 seasons + Masopust on branch `claude/seasons-masopust-1ee161` (from main 69607e7, NOT deployed, NOT merged). Season table `public/piece-sets/seasons.json` (rules MM-DD / easter±N / ashwed±N, src/seasons.ts), one switch named after the open season, per-season storage keys `skm.season.<id>`, `skm.animal.season.<id>`, `skm.opponent.season.<id>` (Christmas falls back to skm.christmas / skm.animal.xmas / skm.opponent.xmas), board class `skm-board-<id>`. Test override `?datum=RRRR-MM-DD` / `?sezona=<id>` (tab only, red strip, choices kept in sessionStorage; `?datum=&sezona=` clears). Dev site without override previews the open or next season (Dec: Christmas, from 7 Jan: Masopust). Masopust 2027 = 26. 1.-9. 2.: 5 characters (koblizci, medvedi, kominici, kobyly, sasci) with PLACEHOLDER art (scripts/make-placeholder-animals.py, `"placeholder": true` hides them on the public build without an override), violet board, owl greetings in the piece-drop announcement, note under the switch, CSS confetti on a seasonal win. animals.json keeps the old `season` window object next to `seasonId` so a PWA on the previous shell keeps reading it. Tests: test:seasons (328 checks incl. Easter/Ash Wednesday 2026-2030, no overlap 1900-2099), test:ui green. Reviewed by an Opus subagent, findings fixed. Screenshots: scripts/shots-seasons.mjs.
  - 2026-11-26 later: real art for all 5 (owner yes, A-20261126-zvireci-sachy-masopust-nakreslit-pet-pos), ChatGPT sheets in assets/source/animals/, cut by extract-animals.py, placeholders removed (commit eef27ff). Masopust now opens by date on production too (26. 1.-9. 2. 2027). Tests green (test:seasons 328, test:ui 21+5). Opus art review: no blocker. Open polish (regenerate only the dark row in ChatGPT, then extract-animals.py <id> and the shots): sasci dark collar is purple like the dark squares -> near-black/red; kominici and sasci dark officers differ from light only by the jacket -> tint the dark headgear (black mitre etc.); koblizci dark face on chocolate glaze reads as a brown human face at 40 px -> put the face on the golden dough with only a chocolate cap. Not done tonight: Edge was closed (owner playing, no heavy work before 00:00).
  - 2026-11-27: polish done (owner: act, don't ask). sasci, kominici and koblizci regenerated as whole sheets in ChatGPT: black/red jester collar, dark headgear for black pieces, doughnut face on golden dough with chocolate cap only. Extracted, contact sheet updated, tests green, independent Opus review: no blocker (optional nit: black koblizci queen/king crowns still bright gold). Commit bfbf3e8. Merge + deploy by 26. 1. 2027 stays with MASTER.
  - Next: the 3 dark-row regenerations above; merge + deploy before 26. 1. 2027 (MASTER, red).
