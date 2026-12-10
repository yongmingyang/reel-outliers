// Reel Outliers: auto-scroll scanner (isolated world).
// Scrolls the window to the bottom in human-paced steps so Instagram's lazy
// loader fetches more reels, until a target count is reached, nothing new
// loads for a while, or stop() is called. Always restores the scroll position.
(() => {
  const RO = (globalThis.ReelOutliers = globalThis.ReelOutliers || {});

  const DEFAULTS = {
    minDelay: 900,
    maxDelay: 1600,
    staleLimit: 6,
    maxRounds: 400,
    nudgePx: 400,
    nudgeDelay: 200,
  };

  function createScanner(options) {
    const opts = Object.assign({}, DEFAULTS, options || {});
    const getCount = typeof opts.getCount === 'function' ? opts.getCount : () => 0;
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};

    let running = false;
    let current = null;
    let stopRequested = false;
    let wake = null; // resolves the pending sleep early

    function readCount() {
      try {
        const n = Number(getCount());
        return isFinite(n) ? n : 0;
      } catch (_) {
        return 0;
      }
    }

    function scrollHeight() {
      try {
        const el = document.documentElement;
        return Math.max(el ? el.scrollHeight : 0, document.body ? document.body.scrollHeight : 0);
      } catch (_) {
        return 0;
      }
    }

    function scrollTo(top) {
      try {
        window.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
      } catch (_) {
        try {
          window.scrollTo(0, Math.max(0, top));
        } catch (__) {
          /* ignore */
        }
      }
    }

    function emit(state) {
      try {
        onProgress(state);
      } catch (_) {
        /* a broken listener must not stop the scan */
      }
    }

    function sleep(ms) {
      return new Promise((resolve) => {
        const done = () => {
          clearTimeout(timer);
          wake = null;
          resolve();
        };
        const timer = setTimeout(done, ms);
        wake = done;
      });
    }

    function randomDelay() {
      const lo = Math.max(0, Number(opts.minDelay) || 0);
      const hi = Math.max(lo, Number(opts.maxDelay) || 0);
      return lo + Math.random() * (hi - lo);
    }

    async function run(target) {
      let startY = 0;
      try {
        startY = window.scrollY || 0;
      } catch (_) {
        /* ignore */
      }
      let count = readCount();
      let reason = 'end';
      let moved = false;
      try {
        emit({ running: true, count, target });
        if (count >= target) {
          reason = 'target';
        } else {
          let lastCount = count;
          let lastHeight = scrollHeight();
          let stale = 0;
          for (let round = 0; ; round++) {
            if (stopRequested) { reason = 'stopped'; break; }
            if (round >= opts.maxRounds) { reason = 'end'; break; }

            moved = true;
            scrollTo(scrollHeight());
            await sleep(randomDelay());
            if (stopRequested) { reason = 'stopped'; break; }

            count = readCount();
            const height = scrollHeight();
            emit({ running: true, count, target });
            if (count >= target) { reason = 'target'; break; }

            if (count > lastCount || height > lastHeight) {
              stale = 0;
            } else {
              stale++;
              if (stale >= opts.staleLimit) { reason = 'end'; break; }
              // The lazy loader is intersection-triggered: move the sentinel
              // out of view and back so it fires again.
              let y = 0;
              try { y = window.scrollY || 0; } catch (_) { /* ignore */ }
              scrollTo(y - opts.nudgePx);
              await sleep(opts.nudgeDelay);
              if (stopRequested) { reason = 'stopped'; break; }
            }
            lastCount = Math.max(lastCount, count);
            lastHeight = Math.max(lastHeight, height);
          }
        }
      } catch (_) {
        reason = stopRequested ? 'stopped' : 'end';
      }
      count = readCount();
      if (moved) scrollTo(startY);
      running = false;
      current = null;
      emit({ running: false, count, target });
      return { reason, count };
    }

    return {
      start(target) {
        if (running && current) return current;
        const t = Number(target);
        running = true;
        stopRequested = false;
        current = run(isFinite(t) ? t : 0);
        return current;
      },
      stop() {
        if (!running) return;
        stopRequested = true;
        if (wake) wake();
      },
      isRunning() {
        return running;
      },
    };
  }

  RO.createScanner = createScanner;
  if (typeof module === 'object' && module.exports) module.exports = { createScanner };
})();
