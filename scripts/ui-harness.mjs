/**
 * Shared harness for the UI smoke suite (scripts/test-ui.mjs) and ad-hoc screenshots:
 * serves the built `dist/` through `vite preview` and drives the installed Microsoft Edge
 * (or Chrome) through playwright-core — no browser download.
 *
 *   UI_BROWSER=chrome        use Google Chrome instead of Edge
 *   UI_BROWSER_PATH=<exe>    an explicit Chromium-based executable
 *   UI_HEADED=1              show the browser window
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright-core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Starts `vite preview` of `dist/` (or another build folder) on a free port; returns its base URL and a close function. */
export async function startPreview(outDir = 'dist') {
  if (!existsSync(resolve(ROOT, outDir, 'index.html'))) throw new Error(`${outDir}/ is missing — run the build first`);
  const server = await preview({ root: ROOT, logLevel: 'error', build: { outDir }, preview: { port: 0, host: '127.0.0.1', strictPort: false, open: false } });
  const address = server.httpServer.address();
  const port = typeof address === 'object' && address ? address.port : 4173;
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () => new Promise((resolve) => server.httpServer.close(() => resolve())),
  };
}

/**
 * playwright-core's own `--disable-features` list (1.66.1, chromiumSwitches.ts). Chromium reads only the
 * last `--disable-features` on the command line, so ours must repeat it; when it still matches, Playwright's
 * flag is dropped and ours is the only one (after an upgrade ours, being last, still wins).
 */
const PLAYWRIGHT_DISABLED =
  'AvoidUnnecessaryBeforeUnloadCheckSync,DestroyProfileOnBrowserClose,HttpsUpgrades,HttpsFirstBalancedModeAutoEnable,' +
  'LensOverlay,MediaRouter,PaintHolding,SuppressFullscreenFromUnfocusedView,ThirdPartyStoragePartitioning,' +
  'AvoidCorsURLLoaderRestartOnRedirect,TcpPortRandomizationWin,OptimizationHints,NetworkTimeServiceQuerying,' +
  'AimEnabled,PreconnectToSearch,msForceBrowserSignIn,msEdgeUpdateLaunchServicesPreferredVersion';

/** No sync, extensions or implicit sign-in in the test browser; it keeps drawing when its window is covered. */
const ISOLATION_ARGS = [
  '--disable-sync',
  '--disable-extensions',
  '--no-default-browser-check',
  '--disable-backgrounding-occluded-windows',
  `--disable-features=${PLAYWRIGHT_DISABLED},msImplicitSignin,CalculateNativeWinOcclusion`,
];

/** Launches the installed Edge (default) or Chrome, on a temporary profile Playwright deletes on close. */
export function launchBrowser() {
  const executablePath = process.env.UI_BROWSER_PATH;
  const channel = executablePath ? undefined : process.env.UI_BROWSER === 'chrome' ? 'chrome' : 'msedge';
  const headless = process.env.UI_HEADED !== '1';
  // Headless tests must not depend on the PC's sound device: on a busy PC it failed under them ("The
  // AudioContext encountered an error from the audio device"), a page error that fails the test.
  return chromium.launch({
    channel,
    executablePath,
    headless,
    ignoreDefaultArgs: [`--disable-features=${PLAYWRIGHT_DISABLED}`],
    args: [...ISOLATION_ARGS, ...(headless ? ['--disable-audio-output'] : [])],
  });
}

export const VIEWPORTS = {
  mobile: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  smallPhone: { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  phoneSE: { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  phone390: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  desktop: { viewport: { width: 1366, height: 768 } },
};

/**
 * A fresh context (empty storage = a genuinely new user) at `viewport`. `local` is written
 * to localStorage before the app runs; the intro splash is skipped for this session only
 * (sessionStorage — it does not make the user look like a returning one).
 */
/**
 * The page clock is fixed (Date only, timers keep running) so tests do not depend on today's date: by
 * default outside the Christmas season, so the seasonal characters never leak into ordinary tests.
 * `date` overrides it (UI_DATE=2026-12-15 reruns the whole suite inside the season).
 */
export const OUT_OF_SEASON = '2026-10-15T12:00:00';

export async function newPage(browser, viewport, { local = null, intro = false, date = process.env.UI_DATE ?? OUT_OF_SEASON, serviceWorkers = 'block' } = {}) {
  const context = await browser.newContext({ ...VIEWPORTS[viewport], locale: 'cs-CZ', serviceWorkers });
  await context.clock.setFixedTime(new Date(date.length === 10 ? `${date}T12:00:00` : date));
  await context.addInitScript(
    ([seed, skipIntro]) => {
      try {
        if (skipIntro) sessionStorage.setItem('skm.introShown', '1');
        if (seed && !sessionStorage.getItem('skm.test.seeded')) {
          for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
          sessionStorage.setItem('skm.test.seeded', '1'); // a reload must not re-seed
        }
      } catch {
        // storage blocked: the app falls back on its own
      }
    },
    [local, !intro],
  );
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('console', (msg) => {
    // A failed request is reported below with its URL instead.
    if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) errors.push(msg.text());
  });
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(`HTTP ${res.status()} ${res.url()}`);
  });
  return { context, page, errors };
}
