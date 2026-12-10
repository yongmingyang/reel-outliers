// Finds reel records anywhere inside Instagram JSON payloads (embedded
// script blobs and API responses) by shape rather than by path.
(() => {
  const RO = (globalThis.ReelOutliers = globalThis.ReelOutliers || {});

  const CODE_RE = /^[A-Za-z0-9_-]{5,}$/;
  const VIEW_FIELDS = ['play_count', 'ig_play_count', 'view_count', 'video_view_count'];
  const MAX_DEPTH = 400;

  const isCount = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const countOrNull = (v) => (isCount(v) ? v : null);

  function idOrNull(v) {
    if (typeof v === 'string' && v !== '') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    return null;
  }

  function toRecord(obj) {
    if (typeof obj.code !== 'string' || !CODE_RE.test(obj.code)) return null;
    let views = null;
    for (const f of VIEW_FIELDS) {
      if (isCount(obj[f])) { views = obj[f]; break; }
    }
    if (views === null) return null;
    const user = obj.user && typeof obj.user === 'object' ? obj.user : null;
    const owner = obj.owner && typeof obj.owner === 'object' ? obj.owner : null;
    const ownerId = (user && (idOrNull(user.pk) || idOrNull(user.id))) || (owner && idOrNull(owner.id)) || null;
    const pinned = Array.isArray(obj.clips_tab_pinned_user_ids) && obj.clips_tab_pinned_user_ids.length > 0;
    return {
      code: obj.code,
      views,
      likes: countOrNull(obj.like_count),
      comments: countOrNull(obj.comment_count),
      pinned,
      ownerId,
      exact: true,
    };
  }

  // views is always set, pinned is never null: compare the nullable fields.
  const filled = (r) => (r.likes !== null) + (r.comments !== null) + (r.ownerId !== null);

  // Iterative pre-order walk (document order), depth-limited, each node visited once.
  function extractReels(value) {
    const byCode = new Map();
    if (value === null || typeof value !== 'object') return [];
    const stack = [value, 0];
    const seen = new Set();
    while (stack.length) {
      const depth = stack.pop();
      const node = stack.pop();
      if (seen.has(node)) continue;
      seen.add(node);
      if (!Array.isArray(node)) {
        const rec = toRecord(node);
        if (rec) {
          const prev = byCode.get(rec.code);
          if (!prev || filled(rec) > filled(prev)) byCode.set(rec.code, rec);
        }
      }
      if (depth >= MAX_DEPTH) continue;
      const children = Array.isArray(node) ? node : Object.values(node);
      for (let i = children.length - 1; i >= 0; i--) {
        const c = children[i];
        if (c !== null && typeof c === 'object') stack.push(c, depth + 1);
      }
    }
    return [...byCode.values()];
  }

  function tryParse(text) {
    try { return { ok: true, value: JSON.parse(text) }; } catch (_) { return { ok: false }; }
  }

  function extractReelsFromText(text) {
    if (typeof text !== 'string') return [];
    const body = text.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;/, '');
    const whole = tryParse(body);
    if (whole.ok) return extractReels(whole.value);
    const docs = [];
    for (const line of body.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const r = tryParse(line);
      if (r.ok) docs.push(r.value);
    }
    return docs.length ? extractReels(docs) : [];
  }

  RO.extractReels = extractReels;
  RO.extractReelsFromText = extractReelsFromText;
  if (typeof module === 'object' && module.exports) module.exports = { extractReels, extractReelsFromText };
})();
