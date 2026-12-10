// Marks outlier tiles on Instagram's reels grid: a tier attribute on the
// anchor (styled by content.css) and one multiple tab inside it. Optionally an
// x-ray readout on every other tile, and one orchestrated reveal.
// apply() runs on every DOM mutation, so it only writes when a value changed;
// a second call with the same input touches nothing and cannot loop.
// The reveal and the focus frame only write attributes, which the page's
// childList observer in main.js does not see, so they never trigger apply().
(() => {
  const RO = (globalThis.ReelOutliers = globalThis.ReelOutliers || {});

  const TIER_ATTR = 'data-ro-tier';
  const DIM_ATTR = 'data-ro-dim';
  // Set on every grid tile we were handed, so the dim rule in content.css can
  // never touch other reel links on the page (sidebar, bio, suggestions).
  const TILE_ATTR = 'data-ro-tile';
  const XRAY_ATTR = 'data-ro-xray'; // on <html> while showAll is on
  const REVEAL_ATTR = 'data-ro-reveal'; // on <html> while the reveal plays
  const WAIT_ATTR = 'data-ro-wait'; // outlier in view, not yet locked by the sweep
  const HIT_ATTR = 'data-ro-hit'; // the sweep has passed this tile
  const FOCUS_ATTR = 'data-ro-focus';
  const LABEL_ATTR = 'data-ro-x'; // tab / readout text, drawn by CSS
  const BADGE_CLASS = 'ro-badge';
  const READOUT_CLASS = 'ro-xray';
  const LINE_CLASS = 'ro-scanline';
  const FLASH_CLASS = 'ro-flash';
  const FLASH_MS = 1600;
  const CODE_RE = /^[A-Za-z0-9_-]+$/;

  // Reveal timeline, ms. Drop back, sweep, count up, hold, release.
  const TIMING = Object.freeze({ dropMs: 120, sweepMs: 860, countMs: 520, holdMs: 320 });
  const SWEEP_START = TIMING.dropMs;
  const SWEEP_END = TIMING.dropMs + TIMING.sweepMs;
  const TRIGGER_OFFSET = 18; // px below a tile's top edge: where its tab sits

  let marked = new Set(); // anchors we currently mark
  let readouts = new Set(); // anchors carrying an x-ray readout
  let lastTiles = [];
  let lastAnalysis = null;
  let lastSettings = null;
  let flashTimer = null;
  let flashAnchor = null;
  let focusAnchor = null;
  let show = null; // the running reveal, or null
  const counting = new Map(); // anchor -> { t0, to } while its tab counts up

  function formatMultiple(x) {
    if (typeof RO.formatMultiple === 'function') return RO.formatMultiple(x);
    if (typeof x !== 'number' || !isFinite(x)) return '–';
    return (x >= 100 ? String(Math.round(x)) : String(Math.round(x * 10) / 10)) + 'x';
  }

  function setA(node, name, value) {
    if (node.getAttribute(name) !== value) node.setAttribute(name, value);
  }

  function dropA(node, name) {
    if (node.hasAttribute(name)) node.removeAttribute(name);
  }

  // Exactly one direct child span of this class, or null.
  function findChild(anchor, cls) {
    let found = null;
    const kids = anchor.children;
    for (let i = kids.length - 1; i >= 0; i--) {
      const el = kids[i];
      if (el.tagName === 'SPAN' && el.classList.contains(cls)) {
        if (found) el.remove(); // keep exactly one
        else found = el;
      }
    }
    return found;
  }

  function ensureChild(anchor, cls) {
    let span = findChild(anchor, cls);
    if (!span) {
      span = document.createElement('span');
      span.className = cls;
      span.setAttribute('aria-hidden', 'true');
      anchor.appendChild(span);
    }
    return span;
  }

  function mark(anchor, row) {
    const tier = row.tier;
    setA(anchor, TIER_ATTR, tier);
    const badge = ensureChild(anchor, BADGE_CLASS);
    setA(badge, TIER_ATTR, tier);
    if (!counting.has(anchor)) setA(badge, LABEL_ATTR, formatMultiple(row.multiple));
  }

  function unmark(anchor) {
    dropA(anchor, TIER_ATTR);
    dropA(anchor, WAIT_ATTR);
    counting.delete(anchor);
    const badge = findChild(anchor, BADGE_CLASS);
    if (badge) badge.remove();
  }

  function setReadout(anchor, row) {
    const span = ensureChild(anchor, READOUT_CLASS);
    setA(span, LABEL_ATTR, formatMultiple(row.multiple));
  }

  function dropReadout(anchor) {
    const span = findChild(anchor, READOUT_CLASS);
    if (span) span.remove();
  }

  function setRootFlag(name, on) {
    const root = document.documentElement;
    if (!root) return;
    if (on) setA(root, name, '');
    else dropA(root, name);
  }

  function apply(tiles, analysis, settings) {
    lastTiles = Array.isArray(tiles) ? tiles : [];
    lastAnalysis = analysis || null;
    lastSettings = settings || null;
    const next = new Set();
    const nextReadouts = new Set();
    const wantReadouts = !!((settings && settings.showAll) || show);

    if (analysis && analysis.byCode && typeof analysis.byCode.get === 'function') {
      for (const tile of lastTiles) {
        if (!tile || !tile.anchor || !tile.code) continue;
        if (!tile.anchor.hasAttribute(TILE_ATTR)) tile.anchor.setAttribute(TILE_ATTR, '');
        const row = analysis.byCode.get(tile.code);
        if (!row) continue;
        if (row.tier === 'viral' || row.tier === 'notable') {
          mark(tile.anchor, row);
          next.add(tile.anchor);
        } else if (wantReadouts && typeof row.multiple === 'number' && isFinite(row.multiple)) {
          setReadout(tile.anchor, row);
          nextReadouts.add(tile.anchor);
        }
      }
    }

    for (const anchor of marked) {
      if (!next.has(anchor) && anchor.isConnected) unmark(anchor);
    }
    marked = next;
    for (const anchor of readouts) {
      if (!nextReadouts.has(anchor) && anchor.isConnected) dropReadout(anchor);
    }
    readouts = nextReadouts;

    // Dim only when there is something to look at; dimming a grid with no
    // outliers would just grey out the whole page.
    const hasOutliers = !!(analysis && Array.isArray(analysis.outliers) && analysis.outliers.length);
    setRootFlag(DIM_ATTR, !!(settings && settings.dimOthers) && hasOutliers);
    setRootFlag(XRAY_ATTR, !!(settings && settings.showAll));
  }

  function stopFlash() {
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = null;
    if (flashAnchor) flashAnchor.classList.remove(FLASH_CLASS);
    flashAnchor = null;
  }

  function clear() {
    stopReveal();
    stopFlash();
    setFocus(null);
    for (const anchor of marked) unmark(anchor);
    for (const anchor of readouts) dropReadout(anchor);
    marked = new Set();
    readouts = new Set();
    // Sweep anything left behind (e.g. anchors React re-created).
    document.querySelectorAll('a[' + TIER_ATTR + ']').forEach(unmark);
    document.querySelectorAll('a > span.' + BADGE_CLASS + ', a > span.' + READOUT_CLASS).forEach((el) => el.remove());
    document.querySelectorAll('a[' + TILE_ATTR + ']').forEach((el) => el.removeAttribute(TILE_ATTR));
    setRootFlag(DIM_ATTR, false);
    setRootFlag(XRAY_ATTR, false);
    lastTiles = [];
    lastAnalysis = null;
  }

  function reducedMotion() {
    return !!(globalThis.matchMedia && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function anchorFor(code) {
    if (typeof code !== 'string' || !CODE_RE.test(code)) return null;
    for (const tile of lastTiles) {
      if (tile && tile.code === code && tile.anchor && tile.anchor.isConnected) return tile.anchor;
    }
    return null;
  }

  function flash(code) {
    const anchor = anchorFor(code);
    if (!anchor) return;
    stopFlash();
    anchor.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    void anchor.offsetWidth; // restart the animation if it was mid-run
    anchor.classList.add(FLASH_CLASS);
    flashAnchor = anchor;
    flashTimer = setTimeout(stopFlash, FLASH_MS);
  }

  // A strong temporary frame on one tile, so the eye links list and grid.
  function setFocus(code) {
    const anchor = code == null ? null : anchorFor(code);
    if (anchor === focusAnchor) return;
    if (focusAnchor) dropA(focusAnchor, FOCUS_ATTR);
    focusAnchor = anchor;
    if (anchor) setA(anchor, FOCUS_ATTR, '');
  }

  // ---------- the reveal ----------

  function bezier(x1, y1, x2, y2) {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    const sx = (t) => ((ax * t + bx) * t + cx) * t;
    const sy = (t) => ((ay * t + by) * t + cy) * t;
    const dx = (t) => (3 * ax * t + 2 * bx) * t + cx;
    return (x) => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 6; i++) {
        const d = dx(t);
        if (Math.abs(d) < 1e-6) break;
        t -= (sx(t) - x) / d;
      }
      return sy(Math.min(1, Math.max(0, t)));
    };
  }
  // The count races, then lands: almost all of the travel in the first third.
  const EASE_COUNT = bezier(0.22, 1, 0.36, 1);

  function isRevealing() {
    return !!show;
  }

  // Plays once (about 1.8 s), then settles into the steady state. Returns the
  // timing so the panel can move with it, or null when nothing plays
  // (already playing, reduced motion, nothing analysed yet).
  function reveal() {
    if (show || reducedMotion()) return null;
    const a = lastAnalysis;
    if (!a || !a.sufficient || !a.byCode) return null;
    const root = document.documentElement;
    if (!root || !document.body) return null;

    show = { raf: 0, start: 0, line: null, queue: [], qi: 0 };
    apply(lastTiles, lastAnalysis, lastSettings); // readouts on every tile

    // One batch of layout reads; nothing below reads layout again.
    const vh = window.innerHeight || root.clientHeight || 800;
    const queue = [];
    for (const tile of lastTiles) {
      const anchor = tile && tile.anchor;
      if (!anchor || !anchor.isConnected) continue;
      const row = a.byCode.get(tile.code);
      if (!row) continue;
      const r = anchor.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= vh || r.width === 0) continue;
      const outlier = row.tier === 'viral' || row.tier === 'notable';
      queue.push({ anchor, row, outlier, y: Math.max(0, r.top + TRIGGER_OFFSET) });
    }
    queue.sort((p, q) => p.y - q.y);
    // Sweep from the top of the first visible tile, so every frame of the
    // sweep is spent on the grid, not on the profile header above it.
    const top = queue.length ? Math.max(0, Math.min(queue[0].y - TRIGGER_OFFSET, vh * 0.6)) : 0;
    for (const item of queue) if (item.outlier) setA(item.anchor, WAIT_ATTR, '');
    show.queue = queue;

    show.top = top;
    show.vh = vh;
    // Hold briefly once the last count has landed (or the line has left), then release.
    const timeAt = (y) => SWEEP_START + ((y - top) / Math.max(1, vh - top)) * TIMING.sweepMs;
    let settle = SWEEP_END;
    for (const item of queue) if (item.outlier) settle = Math.max(settle, timeAt(item.y) + TIMING.countMs);
    show.end = Math.round(settle + TIMING.holdMs);

    setA(root, REVEAL_ATTR, 'drop');
    show.start = performance.now();
    show.raf = requestAnimationFrame(frame);
    return { sweepStart: SWEEP_START, sweepMs: TIMING.sweepMs, total: show.end };
  }

  function makeLine(y) {
    const line = document.createElement('div');
    line.className = LINE_CLASS;
    line.setAttribute('aria-hidden', 'true');
    // Inline and important: content.css resets the element with all: initial.
    line.style.setProperty('transform', 'translate3d(0,' + (y - 1).toFixed(1) + 'px,0)', 'important');
    document.documentElement.appendChild(line);
    return line;
  }

  function hit(item, now) {
    const anchor = item.anchor;
    if (!anchor.isConnected) return;
    if (item.outlier && anchor.hasAttribute(TIER_ATTR)) {
      const badge = findChild(anchor, BADGE_CLASS);
      if (badge) {
        counting.set(anchor, { t0: now, to: item.row.multiple, badge });
        setA(badge, LABEL_ATTR, '1.0x');
      }
    }
    dropA(anchor, WAIT_ATTR);
    setA(anchor, HIT_ATTR, '');
  }

  function frame(now) {
    if (!show) return;
    const t = now - show.start;
    const root = document.documentElement;

    if (t >= SWEEP_START && root.getAttribute(REVEAL_ATTR) === 'drop') setA(root, REVEAL_ATTR, 'sweep');

    // A scanner moves at a constant rate: linear on purpose.
    const p = Math.min(1, Math.max(0, (t - SWEEP_START) / TIMING.sweepMs));
    const y = show.top + p * (show.vh - show.top);
    if (t >= SWEEP_START && p < 1) {
      if (!show.line) show.line = makeLine(y);
      else show.line.style.setProperty('transform', 'translate3d(0,' + (y - 1).toFixed(1) + 'px,0)', 'important');
    } else if (show.line) {
      show.line.remove();
      show.line = null;
    }
    if (t >= SWEEP_START) {
      const q = show.queue;
      while (show.qi < q.length && q[show.qi].y <= y) hit(q[show.qi++], now);
    }

    for (const [anchor, c] of counting) {
      const k = Math.min(1, (now - c.t0) / TIMING.countMs);
      if (k >= 1 || !c.badge.isConnected) {
        counting.delete(anchor);
        if (c.badge.isConnected) setA(c.badge, LABEL_ATTR, formatMultiple(c.to));
        continue;
      }
      const v = 1 + (c.to - 1) * EASE_COUNT(k);
      setA(c.badge, LABEL_ATTR, (v >= 100 ? String(Math.round(v)) : v.toFixed(1)) + 'x');
    }

    if (t >= show.end) {
      stopReveal();
      return;
    }
    show.raf = requestAnimationFrame(frame);
  }

  function stopReveal() {
    if (!show) return;
    const s = show;
    show = null;
    if (s.raf) cancelAnimationFrame(s.raf);
    if (s.line) s.line.remove();
    for (const item of s.queue) {
      dropA(item.anchor, WAIT_ATTR);
      dropA(item.anchor, HIT_ATTR);
    }
    for (const [, c] of counting) if (c.badge.isConnected) setA(c.badge, LABEL_ATTR, formatMultiple(c.to));
    counting.clear();
    setRootFlag(REVEAL_ATTR, false);
    // Clears the transient readouts unless showAll keeps them.
    apply(lastTiles, lastAnalysis, lastSettings);
  }

  RO.highlight = { apply, clear, flash, setFocus, reveal, isRevealing, TIMING };
  if (typeof module === 'object' && module.exports) module.exports = { highlight: RO.highlight };
})();
