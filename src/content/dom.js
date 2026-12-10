// Reel Outliers: reading the Instagram page (isolated world).
// getPageContext is pure and unit tested in Node; the rest needs a DOM.
(() => {
  const RO = (globalThis.ReelOutliers = globalThis.ReelOutliers || {});

  const MESSAGE_SOURCE = 'reel-outliers';
  const USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/;
  const CODE_RE = /\/reel\/([A-Za-z0-9_-]+)/;
  const RESERVED = new Set([
    'explore', 'reels', 'reel', 'p', 'tv', 'direct', 'accounts', 'stories',
    'about', 'legal', 'developer', 'web', 'challenge', 'emails', 'graphql',
    'api', 'static', 'privacy', 'press', 'directory', 'lite', 'session',
    'oauth', 'ads', 'create', 'your_activity', 'archive', 'notifications',
  ]);
  // Second segments that mean "a single post", not a profile tab.
  const SINGLE_POST = new Set(['reel', 'p', 'tv']);
  const EXCLUDED_CONTAINERS = 'nav, header, [role="dialog"], [role="menu"]';

  function getPageContext(loc) {
    if (loc === undefined) loc = typeof location !== 'undefined' ? location : null;
    try {
      const pathname = loc && typeof loc.pathname === 'string' ? loc.pathname : '';
      const segs = pathname.split('/').filter(Boolean);
      if (segs.length === 0) return { kind: 'other', username: null };
      const user = segs[0];
      if (!USERNAME_RE.test(user) || RESERVED.has(user.toLowerCase())) {
        return { kind: 'other', username: null };
      }
      if (segs.length === 1) return { kind: 'profile', username: user };
      const tab = segs[1].toLowerCase();
      if (tab === 'reels') {
        return segs.length === 2 ? { kind: 'reels', username: user } : { kind: 'other', username: null };
      }
      if (SINGLE_POST.has(tab)) return { kind: 'other', username: null };
      return { kind: 'profile', username: user };
    } catch (_) {
      return { kind: 'other', username: null };
    }
  }

  function isOurs(el) {
    try {
      return !!(el && el.closest && el.closest('.ro-badge'));
    } catch (_) {
      return false;
    }
  }

  function parse(text) {
    if (typeof RO.parseCount !== 'function' || typeof text !== 'string') return null;
    const t = text.trim();
    if (!t) return null;
    try {
      const n = RO.parseCount(t);
      return typeof n === 'number' && isFinite(n) && n >= 0 ? n : null;
    } catch (_) {
      return null;
    }
  }

  function isLeaf(el) {
    return el.children.length === 0;
  }

  // Views via the "view count" icon: walk up from the svg and read the first
  // span after it that parses as a count.
  function viewsFromIcon(anchor) {
    const svgs = anchor.querySelectorAll('svg[aria-label]');
    for (const svg of svgs) {
      if (isOurs(svg)) continue;
      const label = svg.getAttribute('aria-label') || '';
      if (!/view/i.test(label)) continue;
      let node = svg.parentElement;
      for (let depth = 0; node && depth < 4; depth++) {
        const spans = node.querySelectorAll('span');
        for (const span of spans) {
          if (isOurs(span) || !isLeaf(span)) continue;
          // Only spans that come after the icon in document order.
          if (!(svg.compareDocumentPosition(span) & 4 /* FOLLOWING */)) continue;
          const n = parse(span.textContent);
          if (n !== null) return n;
        }
        if (node === anchor) break;
        node = node.parentElement;
      }
    }
    return null;
  }

  // Fallback for localised labels: the last leaf span that parses as a count
  // (tile order is likes, comments, views).
  function viewsFromLastSpan(anchor) {
    const spans = anchor.querySelectorAll('span');
    for (let i = spans.length - 1; i >= 0; i--) {
      const span = spans[i];
      if (!isLeaf(span) || isOurs(span)) continue;
      const n = parse(span.textContent);
      if (n !== null) return n;
    }
    return null;
  }

  function readViews(anchor) {
    try {
      const v = viewsFromIcon(anchor);
      return v !== null ? v : viewsFromLastSpan(anchor);
    } catch (_) {
      return null;
    }
  }

  function findTiles(root) {
    if (root === undefined) root = typeof document !== 'undefined' ? document : null;
    const tiles = [];
    if (!root || typeof root.querySelectorAll !== 'function') return tiles;
    const byCode = new Map();
    let anchors;
    try {
      anchors = root.querySelectorAll('a[href*="/reel/"]');
    } catch (_) {
      return tiles;
    }
    for (const anchor of anchors) {
      try {
        if (isOurs(anchor) || anchor.closest(EXCLUDED_CONTAINERS)) continue;
        const m = CODE_RE.exec(anchor.getAttribute('href') || '');
        if (!m) continue;
        const code = m[1];
        const existing = byCode.get(code);
        if (existing) {
          if (existing.views === null) existing.views = readViews(anchor);
          continue;
        }
        const tile = { code, anchor, views: readViews(anchor) };
        byCode.set(code, tile);
        tiles.push(tile);
      } catch (_) {
        /* odd markup: skip this anchor */
      }
    }
    return tiles;
  }

  function readEmbeddedPayloads(doc) {
    if (doc === undefined) doc = typeof document !== 'undefined' ? document : null;
    const out = [];
    if (!doc || typeof doc.querySelectorAll !== 'function') return out;
    try {
      for (const script of doc.querySelectorAll('script[type="application/json"]')) {
        const text = script.textContent || '';
        if (text.indexOf('"play_count"') !== -1) out.push(text);
      }
    } catch (_) {
      /* ignore */
    }
    return out;
  }

  const api = { MESSAGE_SOURCE, getPageContext, findTiles, readEmbeddedPayloads };
  RO.dom = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
