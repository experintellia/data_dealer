// Boot the browser UI: render the loader, await engine replay, hand off
// to app.start.  Imported as a side effect by scripts/esm-entry.ts, so
// the body runs once the bundle IIFE evaluates.

import { getApplication } from './app.js';
import {
  boot,
  getBootPromise,
  getReplayProgress,
  getSyncReport,
  subscribeSyncIssues,
} from './boot.js';
import i18n from './i18n.js';

// In Node (vitest, SSR) there is no DOM and no vendor globals — skip
// the whole UI hand-off so the module is import-safe without jsdom.
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  // boot() handles the no-webxdc case itself; skipping it here left
  // _currentState null and crashed the first getState() call.
  boot();

  const $ = jQuery ?? globalThis.$;
  if (!$) throw new Error('bootstrap.ts: jQuery global not found');
  const app = getApplication();

  $('#dd-control').html(app.renderView('loader.html'));

  const loaderEl = document.getElementById('loader') as HTMLProgressElement | null;
  let lastSerial = -1;
  let lastMax = -1;
  const progressTimer: ReturnType<typeof setInterval> = setInterval(() => {
    const p = getReplayProgress();
    if (loaderEl && p.max_serial > 0 && (p.serial !== lastSerial || p.max_serial !== lastMax)) {
      loaderEl.value = p.serial;
      loaderEl.max = p.max_serial;
      lastSerial = p.serial;
      lastMax = p.max_serial;
    }
    if (p.done) {
      if (loaderEl && p.max_serial > 0) loaderEl.value = loaderEl.max;
      clearInterval(progressTimer);
    }
  }, 100);

  const showFatal = (message: string, err: unknown): void => {
    console.error('Game start failed:', message, err);
    if (err && typeof err === 'object' && 'stack' in err)
      console.error((err as { stack?: string }).stack);
    const detail =
      err && typeof err === 'object' && 'message' in err
        ? String((err as { message?: unknown }).message)
        : String(err || '');
    // Headline via .html() so the <br> renders; detail via .text() so
    // attacker-influenced err.message is escaped.
    $('#loadertext').html('Sorry, the Game failed to start.<br><small style="opacity:.7"></small>');
    $('#loadertext small').text(message + (detail ? ': ' + detail : ''));
  };

  // One line at the top when this player's own updates show they played on
  // two devices at once (scripts/sequencer.ts): the later snapshot wins, so
  // progress from one device may be missing.  Shown once per session.
  let syncWarned = false;
  const showSyncWarning = (): void => {
    if (syncWarned) return;
    syncWarned = true;
    const bar = document.createElement('div');
    bar.id = 'dd-sync-warning';
    bar.setAttribute('role', 'status');
    bar.style.cssText =
      'position:fixed;top:0;left:0;right:0;z-index:10000;padding:6px 36px 6px 12px;' +
      'background:#5a1f1f;color:#fff;font:14px sans-serif';
    bar.textContent = i18n.gettext('sync two devices warning');
    const close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('aria-label', 'OK');
    close.textContent = '×';
    close.style.cssText =
      'position:absolute;top:0;right:0;width:32px;height:100%;border:0;' +
      'background:transparent;color:#fff;font-size:18px';
    close.addEventListener('click', () => bar.remove());
    bar.appendChild(close);
    document.body.appendChild(bar);
  };
  const watchSync = (): void => {
    if (getSyncReport().forks > 0) showSyncWarning();
    subscribeSyncIssues((kind) => {
      if (kind === 'fork') showSyncWarning();
    });
  };

  const continueStart = (): void => {
    clearInterval(progressTimer);
    app.loadViews().then(
      () => {
        console.info('Starting Game');
        try {
          const started = app.start();
          // After start, so the player's locale is set for the message.
          started.then(watchSync);
          started.fail(function (...args) {
            showFatal('app.start rejected', args.length ? args[0] : null);
          });
        } catch (err) {
          showFatal('app.start threw', err);
        }
      },
      (err: unknown) => showFatal('app.loadViews rejected', err)
    );
  };

  const bootPromise = getBootPromise();
  if (bootPromise && typeof bootPromise.then === 'function') {
    bootPromise.then(continueStart, (err) => {
      clearInterval(progressTimer);
      showFatal('engine replay failed', err);
    });
  } else {
    continueStart();
  }
}
