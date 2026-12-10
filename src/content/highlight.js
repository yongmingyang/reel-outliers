// Marks outlier tiles on Instagram's reels grid: a tier attribute on the
// anchor (styled by content.css) and one multiple badge inside it.
// apply() runs on every DOM mutation, so it only writes when a value changed;
// a second call with the same input touches nothing and cannot loop.
(() => {
  const RO = (globalThis.ReelOutliers = globalThis.ReelOutliers || {});

  const TIER_ATTR = 'data-ro-tier';
  const DIM_ATTR = 'data-ro-dim';
  // Set on every grid tile we were handed, so the dim rule in content.css can
  // never touch other reel links on the page (sidebar, bio, suggestions).
  const TILE_ATTR = 'data-ro-tile';
  const BADGE_CLASS = 'ro-badge';
  const FLASH_CLASS = 'ro-flash';
  const FLASH_MS = 1600;
  const CODE_RE = /^[A-Za-z0-9_-]+$/;

  let marked = new Set(); // anchors we currently mark
  let lastTiles = [];
  let flashTimer = null;
  let flashAnchor = null;

  function formatMultiple(x) {
    if (typeof RO.formatMultiple === 'function') return RO.formatMultiple(x);
    if (typeof x !== 'number' || !isFinite(x)) return '–';
    return (x >= 100 ? String(Math.round(x)) : String(Math.round(x * 10) / 10)) + 'x';
  }

  function findBadge(anchor) {
    let found = null;
    const kids = anchor.children;
    for (let i = kids.length - 1; i >= 0; i--) {
      const el = kids[i];
      if (el.tagName === 'SPAN' && el.classList.contains(BADGE_CLASS)) {
        if (found) el.remove(); // keep exactly one
        else found = el;
      }
    }
    return found;
  }

  function mark(anchor, row) {
    const tier = row.tier;
    if (anchor.getAttribute(TIER_ATTR) !== tier) anchor.setAttribute(TIER_ATTR, tier);
    let badge = findBadge(anchor);
    if (!badge) {
      badge = document.createElement('span');
      badge.className = BADGE_CLASS;
      badge.setAttribute('aria-hidden', 'true');
      anchor.appendChild(badge);
    }
    if (badge.getAttribute(TIER_ATTR) !== tier) badge.setAttribute(TIER_ATTR, tier);
    const text = formatMultiple(row.multiple);
    if (badge.textContent !== text) badge.textContent = text;
  }

  function unmark(anchor) {
    if (anchor.hasAttribute(TIER_ATTR)) anchor.removeAttribute(TIER_ATTR);
    const badge = findBadge(anchor);
    if (badge) badge.remove();
  }

  function setDim(on) {
    const root = document.documentElement;
    if (!root) return;
    if (on && !root.hasAttribute(DIM_ATTR)) root.setAttribute(DIM_ATTR, '');
    else if (!on && root.hasAttribute(DIM_ATTR)) root.removeAttribute(DIM_ATTR);
  }

  function apply(tiles, analysis, settings) {
    lastTiles = Array.isArray(tiles) ? tiles : [];
    const next = new Set();

    if (analysis && analysis.byCode && typeof analysis.byCode.get === 'function') {
      for (const tile of lastTiles) {
        if (!tile || !tile.anchor || !tile.code) continue;
        if (!tile.anchor.hasAttribute(TILE_ATTR)) tile.anchor.setAttribute(TILE_ATTR, '');
        const row = analysis.byCode.get(tile.code);
        if (row && (row.tier === 'viral' || row.tier === 'notable')) {
          mark(tile.anchor, row);
          next.add(tile.anchor);
        }
      }
    }

    for (const anchor of marked) {
      if (!next.has(anchor) && anchor.isConnected) unmark(anchor);
    }
    marked = next;

    // Dim only when there is something to look at; dimming a grid with no
    // outliers would just grey out the whole page.
    const hasOutliers = !!(analysis && Array.isArray(analysis.outliers) && analysis.outliers.length);
    setDim(!!(settings && settings.dimOthers) && hasOutliers);
  }

  function stopFlash() {
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = null;
    if (flashAnchor) flashAnchor.classList.remove(FLASH_CLASS);
    flashAnchor = null;
  }

  function clear() {
    stopFlash();
    for (const anchor of marked) unmark(anchor);
    marked = new Set();
    // Sweep anything left behind (e.g. anchors React re-created).
    document.querySelectorAll('a[' + TIER_ATTR + ']').forEach(unmark);
    document.querySelectorAll('a > span.' + BADGE_CLASS).forEach((el) => el.remove());
    document.querySelectorAll('a[' + TILE_ATTR + ']').forEach((el) => el.removeAttribute(TILE_ATTR));
    setDim(false);
    lastTiles = [];
  }

  function reducedMotion() {
    return !!(globalThis.matchMedia && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function flash(code) {
    if (typeof code !== 'string' || !CODE_RE.test(code)) return;
    let anchor = null;
    for (const tile of lastTiles) {
      if (tile && tile.code === code && tile.anchor && tile.anchor.isConnected) {
        anchor = tile.anchor;
        break;
      }
    }
    if (!anchor) return;

    stopFlash();
    anchor.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    void anchor.offsetWidth; // restart the animation if it was mid-run
    anchor.classList.add(FLASH_CLASS);
    flashAnchor = anchor;
    flashTimer = setTimeout(stopFlash, FLASH_MS);
  }

  RO.highlight = { apply, clear, flash };
  if (typeof module === 'object' && module.exports) module.exports = { highlight: RO.highlight };
})();
