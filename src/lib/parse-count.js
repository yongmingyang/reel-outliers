// Parses abbreviated, localised view/like/comment counts ("44.5m", "12,3 K",
// "1.2万", "3,4 млн") into integers. Strict: anything else is null.
(() => {
  const RO = (globalThis.ReelOutliers = globalThis.ReelOutliers || {});

  // Lowercase suffix -> multiplier. "mil" is deliberately absent (ambiguous).
  const SUFFIXES = new Map([
    ['k', 1e3], ['thousand', 1e3], ['千', 1e3], ['тыс', 1e3], ['тыс.', 1e3],
    ['万', 1e4],
    ['m', 1e6], ['million', 1e6], ['mio', 1e6], ['mio.', 1e6], ['млн', 1e6], ['млн.', 1e6],
    ['亿', 1e8],
    ['b', 1e9], ['billion', 1e9], ['mrd', 1e9], ['mrd.', 1e9], ['млрд', 1e9], ['млрд.', 1e9],
  ]);

  // Number part, then optional whitespace, then the rest (must be a known suffix or empty).
  const SHAPE = /^([0-9][0-9., ]*?)\s*([^0-9., ].*)?$/;
  const DECIMAL = /^[0-9]+(?:[.,][0-9]{1,2})?$/;
  const GROUPED = /^[0-9]{1,3}([,. ])[0-9]{3}(?:\1[0-9]{3})*$/;

  function finish(n) {
    const r = Math.round(n);
    return Number.isSafeInteger(r) && r >= 0 ? r : null;
  }

  function parseCount(text) {
    if (typeof text === 'number') return Number.isFinite(text) && text >= 0 ? finish(text) : null;
    if (typeof text !== 'string') return null;
    const s = text.replace(/[    ]/g, ' ').trim().toLowerCase();
    const m = SHAPE.exec(s);
    if (!m) return null;
    const num = m[1];
    const suffix = m[2];

    if (suffix !== undefined) {
      const mult = SUFFIXES.get(suffix);
      if (mult === undefined || !DECIMAL.test(num)) return null;
      return finish(Number(num.replace(',', '.')) * mult);
    }
    if (/^[0-9]+$/.test(num)) return finish(Number(num));
    if (GROUPED.test(num)) return finish(Number(num.replace(/[,. ]/g, '')));
    return null;
  }

  RO.parseCount = parseCount;
  if (typeof module === 'object' && module.exports) module.exports = { parseCount };
})();
