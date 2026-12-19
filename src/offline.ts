/**
 * "Stáhnout pro offline" (2026-12-19): downloads everything the game needs to be played with
 * no network at all — every piece set, the engine, and all "sova čte nahlas" clips in the one
 * format this browser plays — into the service worker's caches (scripts/sw-template.js, the
 * OFFLINE_* messages). The worker does the fetching; this module only asks, shows progress
 * and nudges it again if the browser stopped the worker mid-way (the next run only fetches
 * what is still missing, so the download is resumable across reloads too).
 *
 *  - In the home-screen app (display-mode standalone, iOS `navigator.standalone`) it starts by
 *    itself, a few seconds after launch, whenever something is missing and we are online.
 *  - In a browser tab it starts from the button in ⚙ Nastavení; once asked for, it resumes by
 *    itself on later visits (`skm.offline` = 'on') until it is complete.
 *  - `navigator.storage.persist()` is requested when a download starts, so the browser does
 *    not evict ~50-70 MB the player chose to keep (best effort: browsers may say no).
 *
 * Production builds only (no service worker in `vite` dev) — the row stays hidden otherwise.
 * Nothing new is sent anywhere: the worker fetches only our own files and the same R2 clip
 * URLs the lessons already request.
 */
import { detectVoiceFormat, readVoiceFormat } from './lessons/voice';
import type { VoiceFormat } from './lessons/audio-urls';

export const OFFLINE_STORAGE_KEY = 'skm.offline';

interface ProgressMessage {
  type: 'OFFLINE_PROGRESS';
  state: 'idle' | 'running' | 'done' | 'error';
  format: VoiceFormat;
  done: number;
  total: number;
  failed?: number;
  /** Read-aloud clips already cached. */
  audioDone?: number;
  /** Estimated size of what is still missing. */
  bytes: number;
}

export interface OfflineControls {
  row: HTMLElement;
  button: HTMLButtonElement;
  progress: HTMLProgressElement;
  status: HTMLElement;
  storage: Storage | null;
}

/** Restart a download the worker has gone quiet on for this long (it may have been stopped). */
const WATCHDOG_MS = 20_000;
/** Let the app boot (engine, pieces) before an automatic download competes for the network. */
const AUTO_START_DELAY_MS = 4_000;
/** Automatic retries of a download that ended with failed files, per start. */
const MAX_ERROR_RUNS = 3;

function isStandalone(): boolean {
  try {
    if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
  } catch {
    // old browser
  }
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function megabytes(bytes: number): string {
  return `asi ${Math.max(1, Math.round(bytes / 1_000_000 / 5) * 5)} MB`;
}

function percent(done: number, total: number): number {
  return total > 0 ? Math.floor((done / total) * 100) : 0;
}

function isProgressMessage(data: unknown): data is ProgressMessage {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  return d.type === 'OFFLINE_PROGRESS' && typeof d.done === 'number' && typeof d.total === 'number' && typeof d.state === 'string';
}

export function initOfflineDownload(controls: OfflineControls): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !('caches' in window)) return;
  const { row, button, progress, status, storage } = controls;

  let last: ProgressMessage | null = null;
  let wanted = false; // a download was asked for in this tab (button or automatic)
  let lastMessageAt = 0;
  let watchdog: ReturnType<typeof setInterval> | null = null;
  let errorRuns = 0;

  const requested = (): boolean => {
    try {
      return storage?.getItem(OFFLINE_STORAGE_KEY) === 'on';
    } catch {
      return false;
    }
  };
  const remember = (): void => {
    try {
      storage?.setItem(OFFLINE_STORAGE_KEY, 'on');
    } catch {
      // storage blocked: it just will not resume by itself next time
    }
  };

  const worker = async (): Promise<ServiceWorker | null> => {
    try {
      const registration = await navigator.serviceWorker.ready;
      return registration.active;
    } catch {
      return null;
    }
  };

  let active = false; // a worker is active: only then is there anything to show
  const render = (): void => {
    if (!active) return;
    row.hidden = false;
    const msg = last;
    const size = msg ? ` (${megabytes(msg.bytes)})` : '';
    progress.hidden = true;
    button.hidden = false;
    button.disabled = false;
    if (!msg) {
      button.textContent = 'Stáhnout čtení nahlas pro offline';
      status.textContent = 'Stáhne i všechny figurky, aby šlo hrát bez internetu.';
      return;
    }
    if (msg.state === 'done') {
      button.hidden = true;
      status.textContent = '✓ Staženo: hra i čtení nahlas fungují bez internetu.';
      return;
    }
    if (msg.state === 'running') {
      button.disabled = true;
      button.textContent = `Stahuji… ${percent(msg.done, msg.total)} %`;
      progress.hidden = false;
      progress.max = Math.max(1, msg.total);
      progress.value = msg.done;
      status.textContent = 'Nech hru otevřenou, ať se to dostáhne.';
      return;
    }
    // "Partial" only once some clips are in: the pieces/engine a first visit already cached do not count.
    const partial = (msg.audioDone ?? 0) > 0 && msg.done < msg.total;
    if (!navigator.onLine) {
      button.disabled = true;
      button.textContent = `Stáhnout čtení nahlas pro offline${size}`;
      status.textContent = partial
        ? `Staženo ${percent(msg.done, msg.total)} %. Zbytek se stáhne, až budeš na internetu.`
        : 'Stáhnout půjde, až budeš na internetu.';
      return;
    }
    if (msg.state === 'error') {
      button.textContent = 'Pokračovat ve stahování';
      status.textContent = `Stahování se přerušilo (${percent(msg.done, msg.total)} %). Zkus to znovu.`;
      return;
    }
    button.textContent = partial ? `Dostáhnout pro offline${size}` : `Stáhnout čtení nahlas pro offline${size}`;
    status.textContent = partial
      ? `Staženo ${percent(msg.done, msg.total)} %.`
      : 'Stáhne i všechny figurky, aby šlo hrát bez internetu.';
  };

  const stopWatchdog = (): void => {
    if (watchdog !== null) clearInterval(watchdog);
    watchdog = null;
  };

  const startWatchdog = (format: VoiceFormat): void => {
    if (watchdog !== null) return;
    watchdog = setInterval(() => {
      if (!wanted || last?.state === 'done') {
        stopWatchdog();
        return;
      }
      if (navigator.onLine && Date.now() - lastMessageAt > WATCHDOG_MS) {
        lastMessageAt = Date.now();
        void worker().then((sw) => sw?.postMessage({ type: 'OFFLINE_DOWNLOAD', format }));
      }
    }, 5_000);
  };

  /** Asks the worker to download (or resume); `explicit` = the player pressed the button. */
  const download = async (explicit: boolean): Promise<void> => {
    if (!navigator.onLine) {
      render();
      return;
    }
    wanted = true;
    errorRuns = 0;
    if (explicit) remember();
    button.disabled = true;
    button.textContent = 'Připravuji…';
    // Best effort, never blocks: a browser may grant persistence only to installed apps.
    void navigator.storage?.persist?.().catch(() => false);
    const format = await detectVoiceFormat();
    if (!format) {
      wanted = false;
      last = last ? { ...last, state: 'error' } : null;
      status.textContent = 'Nepodařilo se spojit se serverem. Zkus to za chvíli znovu.';
      button.disabled = false;
      button.textContent = 'Zkusit znovu';
      return;
    }
    if (explicit && last && last.format === format && last.state !== 'done') {
      try {
        const estimate = await navigator.storage?.estimate?.();
        const free = estimate?.quota !== undefined && estimate.usage !== undefined ? estimate.quota - estimate.usage : Infinity;
        const needed = last.bytes;
        if (free < needed) {
          wanted = false;
          render();
          status.textContent = 'V zařízení není dost volného místa.';
          return;
        }
      } catch {
        // no estimate: just try
      }
    }
    const sw = await worker();
    if (!sw) {
      wanted = false;
      render();
      return;
    }
    lastMessageAt = Date.now();
    sw.postMessage({ type: 'OFFLINE_DOWNLOAD', format });
    startWatchdog(format);
  };

  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    if (!isProgressMessage(event.data)) return;
    // Only the worker that controls this page: after "Obnovit" an outgoing (redundant) worker
    // may still be finishing its own run and must not flip the UI to "✓ Staženo".
    const controller = navigator.serviceWorker.controller;
    if (controller && event.source && event.source !== controller) return;
    last = event.data;
    lastMessageAt = Date.now();
    if (last.state === 'done') {
      wanted = false;
      stopWatchdog();
    } else if (last.state === 'running') {
      // A run started elsewhere (before a reload, another tab): watch it too, so a worker the
      // browser stops mid-way is asked to resume instead of the button hanging on "Stahuji…".
      wanted = true;
      startWatchdog(last.format);
    } else if (last.state === 'error') {
      // Finished with some files failed (flaky network): the watchdog asks again later, but
      // not forever - a file that keeps failing must not make the phone retry all day.
      errorRuns++;
      if (errorRuns >= MAX_ERROR_RUNS) {
        wanted = false;
        stopWatchdog();
      }
    }
    render();
  });

  button.addEventListener('click', () => void download(true));

  window.addEventListener('online', () => {
    render();
    if ((wanted || requested() || isStandalone()) && last?.state !== 'done' && last?.state !== 'running') void download(false);
  });
  window.addEventListener('offline', render);

  // The row only appears once a worker is active: with no service worker (blocked, private
  // mode, an old browser) `ready` never resolves and the button would just hang.
  void (async () => {
    const sw = await worker();
    if (!sw) return;
    active = true;
    render();
    // The format this browser decodes, if already known; an unknown one is assumed AAC (what
    // Safari/iOS plays) only for this status line - the download itself detects it for real.
    sw.postMessage({ type: 'OFFLINE_STATUS', format: readVoiceFormat() ?? 'm4a' });
    if (isStandalone() || requested()) {
      setTimeout(() => {
        if (last?.state !== 'done' && last?.state !== 'running') void download(false);
      }, AUTO_START_DELAY_MS);
    }
  })();
}
