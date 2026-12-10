// Harness: count formatting and reel tile markup, shared by server.js (SSR)
// and page.js (lazy-loaded tiles) so both produce identical HTML.
// Markup follows the "Tile markup" block in docs/ARCHITECTURE.md exactly.
(function (root) {
  'use strict';

  function trunc1(x) {
    return Math.floor(x * 10) / 10;
  }

  function group(n, sep) {
    return String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  }

  // Instagram en-GB style: 6,079 / 12.3k / 413k / 44.5m / 1.2b
  function formatEn(n) {
    if (n < 10000) return group(n, ',');
    const units = [[1e9, 'b'], [1e6, 'm'], [1e3, 'k']];
    for (const [size, suffix] of units) {
      if (n >= size) {
        const v = n / size;
        const s = v >= 100 ? String(Math.floor(v)) : String(trunc1(v));
        return s + suffix;
      }
    }
    return String(n);
  }

  // German style: 6.079 / 413.074 / 44,5 Mio. / 1,2 Mrd.
  function formatDe(n) {
    if (n < 1e6) return group(n, '.');
    const [size, suffix] = n >= 1e9 ? [1e9, 'Mrd.'] : [1e6, 'Mio.'];
    const v = n / size;
    const s = v >= 100 ? String(Math.floor(v)) : String(trunc1(v)).replace('.', ',');
    return s + ' ' + suffix;
  }

  function formatCount(n, locale) {
    if (typeof n !== 'number' || !isFinite(n)) return '';
    return locale === 'de' ? formatDe(n) : formatEn(n);
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Deterministic gradient per code, stands in for the thumbnail.
  function gradient(code) {
    let h = 0;
    for (let i = 0; i < code.length; i++) h = (h * 31 + code.charCodeAt(i)) >>> 0;
    const a = h % 360;
    const b = (a + 40 + (h >> 9) % 120) % 360;
    return 'linear-gradient(' + (h % 180) + 'deg, hsl(' + a + ',70%,55%), hsl(' + b + ',65%,35%)';
  }

  const VIEW_LABEL = { en: 'View count icon', de: 'Symbol für die Anzahl der Aufrufe' };

  // cls: map of role -> obfuscated class string (see server.js classMap()).
  function tileHtml(node, username, locale, cls) {
    const c = (k) => ' class="' + esc(cls[k] || '') + '"';
    const label = VIEW_LABEL[locale] || VIEW_LABEL.en;
    const count = (n) => esc(formatCount(n, locale));
    const href = '/' + esc(username) + '/reel/' + esc(node.code) + '/';
    return (
      '<div' + c('cell') + '>' +
        '<a role="link"' + c('anchor') + ' href="' + href + '" tabindex="0">' +
          '<div' + c('thumb') + ' style="background-image: ' + esc(gradient(node.code)) + '"></div>' +
          '<div' + c('overlays') + '>' +
            '<div' + c('hover') + '><div' + c('hoverInner') + ' style=""><div' + c('hoverRow') + '><ul' + c('ul') + '>' +
              '<li' + c('li') + '><span' + c('outer') + ' style=""><span' + c('num') + '>' + count(node.like_count) + '</span></span><span' + c('icon') + '></span></li>' +
              '<li' + c('li') + '><span' + c('outer') + ' style=""><span' + c('num') + '>' + count(node.comment_count) + '</span></span><span' + c('icon') + '></span></li>' +
            '</ul></div></div></div>' +
            '<div' + c('views') + '><div' + c('viewsInner') + ' style=""><div' + c('viewsRow') + '><div' + c('viewsFlex') + '>' +
              '<div' + c('svgWrap') + '><svg aria-label="' + esc(label) + '"' + c('svg') + ' fill="currentColor" height="16" role="img" viewBox="0 0 24 24" width="16"><title>' + esc(label) + '</title><path d="M5.888 22.5a3.46 3.46 0 0 1-1.721-.46l-.003-.002a3.451 3.451 0 0 1-1.72-2.982V4.943a3.445 3.445 0 0 1 5.163-2.987l12.226 7.059a3.444 3.444 0 0 1-.001 5.967l-12.22 7.056a3.462 3.462 0 0 1-1.724.462Z"></path></svg></div>' +
              '<span' + c('outer') + ' style=""><span' + c('num') + '>' + count(node.play_count) + '</span></span>' +
            '</div></div></div></div>' +
          '</div>' +
        '</a>' +
      '</div>'
    );
  }

  const api = { formatCount, tileHtml, gradient, esc };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.__harnessShared = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
