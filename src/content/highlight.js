// Marks outlier tiles on Instagram's reels grid: a tier attribute on the
// anchor (styled by content.css as a magenta or cyan lit edge) and one tag
// inside it showing the multiple. Optionally a plain number on
// every other tile (x-ray), and one orchestrated reveal: the hunt.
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
  const WAIT_ATTR = 'data-ro-wait'; // outlier in view, not yet hit by the ripple
  const HIT_ATTR = 'data-ro-hit'; // the ripple has hit this tile
  const FOCUS_ATTR = 'data-ro-focus';
  const LABEL_ATTR = 'data-ro-x'; // the multiple's text, drawn by CSS
  const BADGE_CLASS = 'ro-badge';
  const BURST_CLASS = 'ro-burst'; // spare <i> in the tag; not drawn in the current look
  const READOUT_CLASS = 'ro-xray';
  const PET_CLASS = 'ro-pet'; // the crowned Pip that sits on a viral tile
  const FX_LAYER_TAG = 'ro-fx-layer';
  const FX_TAG = 'ro-fx';
  const FLASH_CLASS = 'ro-flash';
  const FLASH_MS = 1600;
  const CODE_RE = /^[A-Za-z0-9_-]+$/;

  // Reveal timeline, ms. Drop back, ripple of hits (a short hit-stop after
  // each outlier), count up, banner, release.
  const TIMING = Object.freeze({
    dropMs: 160, // non-outliers fall back before the first hit
    stepMs: 58, // between hits in reading order
    minStepMs: 26, // floor when many tiles are in view
    rippleMaxMs: 900, // the whole ripple fits in this, however many tiles
    hitStopMs: 130, // pause after a viral hit (half after a notable)
    countMs: 640, // a viral number counting up from 1.0x
    bannerGapMs: 240, // last hit to banner
    bannerMs: 1150, // banner on screen
    releaseMs: 640, // banner start to dims lifting
    floatMs: 560, // plain numbers floating away
  });
  const ROW_SNAP = 12; // px: tiles whose tops differ by less share a row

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
    // A spare <i>, made once with the badge, for looks that draw something behind the number.
    if (!badge.firstElementChild) {
      const burst = document.createElement('i');
      burst.className = BURST_CLASS;
      badge.appendChild(burst);
    }
    setA(badge, TIER_ATTR, tier);
    if (!counting.has(anchor)) setA(badge, LABEL_ATTR, formatMultiple(row.multiple));
    // A viral tile keeps a crowned Pip in its free corner (Instagram uses
    // top-right for pinned and bottom-left for views). The strip comes from
    // sprites.js; content.css sizes and steps it.
    const sprites = RO.sprites;
    if (tier === 'viral' && sprites && typeof sprites.url === 'function') {
      const pet = ensureChild(anchor, PET_CLASS);
      if (pet.style.backgroundImage === '') {
        // The user's own image for this slot (skins/skins.js), or Pip.
        const sk = typeof sprites.skin === 'function' ? sprites.skin('gold', 'idle') : null;
        if (sk) {
          pet.setAttribute('data-ro-skin', sk.faces);
          if (sk.motion) pet.setAttribute('data-ro-motion', '');
          if (sk.frames > 1) {
            pet.setAttribute('data-ro-frames', String(sk.frames));
            pet.style.setProperty('--ro-n', String(sk.frames));
            pet.style.setProperty('--ro-ms', sk.ms + 'ms');
            sprites.frameRatio(sk, (r) => pet.style.setProperty('--ro-ar', String(r)));
          }
        }
        pet.style.setProperty('background-image', sk ? sk.url : sprites.url('gold', 'idle'));
      }
    } else {
      const pet = findChild(anchor, PET_CLASS);
      if (pet) pet.remove();
    }
  }

  function unmark(anchor) {
    dropA(anchor, TIER_ATTR);
    dropA(anchor, WAIT_ATTR);
    counting.delete(anchor);
    const badge = findChild(anchor, BADGE_CLASS);
    if (badge) badge.remove();
    const pet = findChild(anchor, PET_CLASS);
    if (pet) pet.remove();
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
    document.querySelectorAll('a > span.' + BADGE_CLASS + ', a > span.' + READOUT_CLASS + ', a > span.' + PET_CLASS).forEach((el) => el.remove());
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

  // Target brackets on one tile, so the eye links list and grid.
  function setFocus(code) {
    const anchor = code == null ? null : anchorFor(code);
    if (anchor === focusAnchor) return;
    if (focusAnchor) dropA(focusAnchor, FOCUS_ATTR);
    focusAnchor = anchor;
    if (anchor) setA(anchor, FOCUS_ATTR, '');
  }

  // ---------- the reveal: the hunt ----------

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

  // Deterministic jitter, so every replay throws its sparkles the same way.
  function jitter(i, salt) {
    const v = Math.sin((i + 1) * 12.9898 + salt * 78.233) * 43758.5453;
    return v - Math.floor(v);
  }

  function isRevealing() {
    return !!show;
  }

  function fx(kind, vars, extra) {
    const node = document.createElement(FX_TAG);
    node.setAttribute('data-k', kind);
    if (extra) for (const k of Object.keys(extra)) node.setAttribute(k, extra[k]);
    for (const k of Object.keys(vars)) {
      const v = vars[k];
      node.style.setProperty('--' + k, typeof v === 'number' ? Math.round(v * 10) / 10 + (k === 'r' ? 'deg' : k === 'd' ? 'ms' : 'px') : v);
    }
    return node;
  }

  function sparks(frag, cx, cy, n, at, spread, colors, salt) {
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2 + jitter(i, salt) * 0.6;
      const dist = spread * (0.55 + jitter(i, salt + 1) * 0.6);
      const size = 9 + jitter(i, salt + 2) * 10;
      frag.appendChild(fx('spark', {
        x: cx - size / 2, y: cy - size / 2, w: size, h: size,
        dx: Math.cos(ang) * dist, dy: Math.sin(ang) * dist * 0.8 - spread * 0.25,
        d: at + jitter(i, salt + 3) * 50,
        c: colors[i % colors.length],
      }, i % 3 === 0 ? { 'data-star': '' } : null));
    }
  }

  function bannerText(a) {
    const outliers = Array.isArray(a.outliers) ? a.outliers : [];
    const v = outliers.filter((r) => r && r.tier === 'viral').length;
    const n = outliers.length - v;
    if (v) return { text: v + ' VIRAL REEL' + (v === 1 ? '!' : 'S!'), loud: true };
    if (n) return { text: n + ' NOTABLE REEL' + (n === 1 ? '' : 'S'), loud: false, quiet: false };
    return { text: 'NO OUTLIERS THIS TIME', loud: false, quiet: true };
  }

  // Plays once (about 2.5 s), then settles into the steady state. Returns the
  // timing so the panel can move with it, or null when nothing plays
  // (already playing, reduced motion, nothing analysed yet).
  function reveal() {
    if (show || reducedMotion()) return null;
    const a = lastAnalysis;
    if (!a || !a.sufficient || !a.byCode) return null;
    const root = document.documentElement;
    if (!root || !document.body) return null;

    show = { raf: 0, start: 0, layer: null, queue: [], qi: 0 };
    apply(lastTiles, lastAnalysis, lastSettings); // plain numbers on every tile

    // One batch of layout reads; nothing below reads layout again.
    const vh = window.innerHeight || root.clientHeight || 800;
    const vw = window.innerWidth || root.clientWidth || 1200;
    const queue = [];
    for (const tile of lastTiles) {
      const anchor = tile && tile.anchor;
      if (!anchor || !anchor.isConnected) continue;
      const row = a.byCode.get(tile.code);
      if (!row) continue;
      const r = anchor.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw || r.width === 0) continue;
      const outlier = row.tier === 'viral' || row.tier === 'notable';
      queue.push({ anchor, row, outlier, viral: row.tier === 'viral', r: { left: r.left, top: r.top, width: r.width, height: r.height }, at: 0 });
    }
    // Reading order: rows top to bottom, then left to right.
    queue.sort((p, q) => (Math.abs(p.r.top - q.r.top) < ROW_SNAP ? p.r.left - q.r.left : p.r.top - q.r.top));

    const n = queue.length;
    const step = n > 1 ? Math.max(TIMING.minStepMs, Math.min(TIMING.stepMs, TIMING.rippleMaxMs / (n - 1))) : 0;
    let t = TIMING.dropMs;
    let lastHit = t;
    let lastOutlier = -1;
    for (const item of queue) {
      item.at = Math.round(t);
      lastHit = item.at;
      if (item.outlier) lastOutlier = item.at;
      t += step;
      if (item.viral) t += TIMING.hitStopMs;
      else if (item.outlier) t += TIMING.hitStopMs / 2;
    }
    const bannerAt = Math.round(Math.max(lastHit + TIMING.bannerGapMs, lastOutlier >= 0 ? lastOutlier + TIMING.countMs * 0.7 : 0));
    const releaseAt = bannerAt + TIMING.releaseMs;
    show.end = Math.max(bannerAt + TIMING.bannerMs, releaseAt + TIMING.floatMs);
    show.releaseAt = releaseAt;

    // Every temporary element, made once, placed and timed with inline
    // properties, in one fixed layer that is removed when the reveal ends.
    const frag = document.createDocumentFragment();
    queue.forEach((item, i) => {
      const { left, top, width: w, height: h } = item.r;
      if (item.outlier) setA(item.anchor, WAIT_ATTR, '');
      frag.appendChild(fx('flash', { x: left, y: top, w, h, d: item.at }, item.outlier ? { 'data-big': '' } : null));
      // A blade from lower left to upper right across the tile.
      const ang = -28 - (i % 3) * 7;
      const len = Math.hypot(w, w * 0.6) * 1.05;
      const sx = left + w * 0.02;
      const sy = top + h * 0.42 + w * 0.32;
      frag.appendChild(fx('slash', { x: sx, y: sy, w: len, r: ang, d: item.at }, item.outlier ? { 'data-big': '' } : null));
      if (!item.outlier) return;
      // Outliers: a crossing second blade, an impact ring, sparkles, and for
      // viral reels a pillar of light through the tile.
      frag.appendChild(fx('slash', { x: left + w * 0.04, y: top + h * 0.12, w: len, r: 34, d: item.at + 55 }, { 'data-big': '' }));
      const cx = left + (item.viral ? 78 : 50);
      const cy = top + (item.viral ? 42 : 28);
      const ring = item.viral ? 170 : 110;
      frag.appendChild(fx('ring', { x: cx - ring / 2, y: cy - ring / 2, w: ring, h: ring, d: item.at + 30 }));
      sparks(frag, cx, cy, item.viral ? 14 : 8, item.at + 40, item.viral ? 120 : 80,
        item.viral ? ['#FF2E88', '#FFFFFF', '#35E6FF', '#FF8FC0'] : ['#35E6FF', '#FFFFFF', '#8A5CFF'], i * 7);
      if (item.viral) {
        const pw = w * 0.62;
        frag.appendChild(fx('pillar', { x: left + w / 2 - pw / 2, y: top - 90, w: pw, h: h + 90, d: item.at + 70 }));
      }
    });

    const b = bannerText(a);
    const by = Math.round(Math.max(64, vh * 0.13));
    if (b.loud) {
      frag.appendChild(fx('glow', { x: vw / 2 - 300, y: by - 50, w: 600, h: 170, d: bannerAt }));
      sparks(frag, vw / 2, by + 32, 12, bannerAt + 60, 230, ['#FF2E88', '#FFFFFF', '#35E6FF', '#8A5CFF'], 99);
    }
    const banner = fx('banner', { y: by, d: bannerAt });
    banner.setAttribute('data-t', b.text);
    if (b.quiet) banner.setAttribute('data-quiet', '');
    frag.appendChild(banner);

    const layer = document.createElement(FX_LAYER_TAG);
    layer.setAttribute('aria-hidden', 'true');
    layer.appendChild(frag);
    root.appendChild(layer);
    show.layer = layer;
    show.queue = queue;

    setA(root, REVEAL_ATTR, 'drop');
    show.start = performance.now();
    show.raf = requestAnimationFrame(frame);
    return {
      sweepStart: TIMING.dropMs,
      sweepMs: Math.max(240, lastHit - TIMING.dropMs + 200),
      bannerAt,
      total: show.end,
    };
  }

  function hit(item, now) {
    const anchor = item.anchor;
    if (!anchor.isConnected) return;
    if (item.outlier && anchor.hasAttribute(TIER_ATTR)) {
      const badge = findChild(anchor, BADGE_CLASS);
      if (badge && item.viral && typeof item.row.multiple === 'number') {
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

    const phase = t >= show.releaseAt ? 'release' : t >= TIMING.dropMs ? 'hunt' : 'drop';
    if (root.getAttribute(REVEAL_ATTR) !== phase) setA(root, REVEAL_ATTR, phase);

    const q = show.queue;
    while (show.qi < q.length && q[show.qi].at <= t) hit(q[show.qi++], now);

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
    if (s.layer) s.layer.remove();
    for (const item of s.queue) {
      dropA(item.anchor, WAIT_ATTR);
      dropA(item.anchor, HIT_ATTR);
    }
    for (const [, c] of counting) if (c.badge.isConnected) setA(c.badge, LABEL_ATTR, formatMultiple(c.to));
    counting.clear();
    setRootFlag(REVEAL_ATTR, false);
    // Clears the transient plain numbers unless showAll keeps them.
    apply(lastTiles, lastAnalysis, lastSettings);
  }

  RO.highlight = { apply, clear, flash, setFocus, reveal, isRevealing, TIMING };
  if (typeof module === 'object' && module.exports) module.exports = { highlight: RO.highlight };
})();
