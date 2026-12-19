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

- 2026-12-19 resume a game after the page was closed (localStorage `skm.savedGame`, dialog Pokračovat / Nová hra), deployed to production on the owner's word ("nasaď hned"). Ported onto main (the first branch was cut from the older social branch, without the Christmas characters); the save also keeps the player's character (random in the Christmas theme). test:ui 25 + 5, test:saved-game 8, test:lessons 186. Friend-character changes are NOT included (see the deploy warning on the social branch).
