// Display strings, CSV export and the copy-to-clipboard summary.
(() => {
  const RO = (globalThis.ReelOutliers = globalThis.ReelOutliers || {});

  const DASH = '–';
  const UNITS = [[1e3, 'K'], [1e6, 'M'], [1e9, 'B']];
  const CSV_HEADER = ['rank', 'username', 'code', 'url', 'views', 'multiple', 'tier', 'likes', 'comments', 'pinned'];

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const group = (int) => String(int).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const stripAt = (u) => (typeof u === 'string' ? u.trim().replace(/^@+/, '') : '');

  // Rounds to one decimal below 100 and to an integer at or above 100,
  // dropping a trailing ".0". Dividing by step (not multiplying v by 10) keeps
  // halves like 12950 / 100 = 129.5 exact.
  function compact(n, unit) {
    const v = n / unit;
    if (v >= 100) return { value: Math.round(v), text: group(Math.round(v)) };
    const tenths = Math.round(n / (unit / 10));
    return { value: tenths / 10, text: tenths % 10 ? (tenths / 10).toFixed(1) : String(tenths / 10) };
  }

  function formatCount(n) {
    if (!isNum(n)) return DASH;
    const sign = n < 0 ? '-' : '';
    const abs = Math.round(Math.abs(n));
    if (abs < 10000) return sign + group(abs);
    let i = abs >= 1e9 ? 2 : abs >= 1e6 ? 1 : 0;
    let c = compact(abs, UNITS[i][0]);
    while (c.value >= 1000 && i < UNITS.length - 1) {
      i += 1;
      c = compact(abs, UNITS[i][0]);
    }
    return sign + c.text + UNITS[i][1];
  }

  function formatMultiple(x) {
    if (!isNum(x)) return DASH;
    const tenths = Math.round(x * 10);
    if (tenths >= 1000) return group(Math.round(x)) + 'x';
    return (tenths % 10 ? (tenths / 10).toFixed(1) : String(tenths / 10)) + 'x';
  }

  function reelUrl(code) {
    return 'https://www.instagram.com/reel/' + encodeURIComponent(String(code)) + '/';
  }

  function csvField(v) {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  const byViewsDesc = (a, b) => (b.views || 0) - (a.views || 0);

  function toCsv(rows, username) {
    const user = stripAt(username);
    const sorted = (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r === 'object').slice().sort(byViewsDesc);
    const lines = [CSV_HEADER.join(',')];
    sorted.forEach((r, i) => {
      lines.push([
        i + 1,
        user,
        r.code,
        reelUrl(r.code),
        isNum(r.views) ? r.views : '',
        isNum(r.multiple) ? r.multiple.toFixed(2) : '',
        r.tier,
        isNum(r.likes) ? r.likes : '',
        isNum(r.comments) ? r.comments : '',
        r.pinned ? 'true' : 'false',
      ].map(csvField).join(','));
    });
    return lines.join('\r\n') + '\r\n';
  }

  function toClipboardText(analysis, username) {
    const user = stripAt(username);
    const lines = [user ? '@' + user + ' reel outliers' : 'Reel outliers'];
    const a = analysis && typeof analysis === 'object' ? analysis : null;
    if (!a || !a.count) {
      lines.push('No reels with view counts yet.');
      return lines.join('\n');
    }

    let summary = a.count + (a.count === 1 ? ' reel' : ' reels') + ' scanned.';
    summary += ' Typical ' + formatCount(a.median) + ' views, average ' + formatCount(a.mean) + '.';
    if (isNum(a.viralThreshold) && isNum(a.median) && a.median > 0) {
      summary += ' Viral = ' + formatMultiple(a.viralThreshold / a.median) + ' typical (' + formatCount(a.viralThreshold) + '+).';
    }
    lines.push(summary, '');

    if (!a.sufficient) {
      lines.push('Too few reels to flag outliers yet.');
      return lines.join('\n');
    }
    const outliers = Array.isArray(a.outliers) ? a.outliers : [];
    const viral = outliers.filter((r) => r.tier === 'viral').sort(byViewsDesc);
    const notable = outliers.filter((r) => r.tier === 'notable').sort(byViewsDesc);
    if (!viral.length && !notable.length) {
      lines.push('No outliers found.');
      return lines.join('\n');
    }
    viral.concat(notable).forEach((r, i) => {
      lines.push(
        (i + 1) + '. ' + formatMultiple(r.multiple) + '  ' + formatCount(r.views) + ' views  ' + reelUrl(r.code) +
          (r.tier === 'notable' ? ' (notable)' : ''),
      );
    });
    return lines.join('\n');
  }

  RO.formatCount = formatCount;
  RO.formatMultiple = formatMultiple;
  RO.reelUrl = reelUrl;
  RO.toCsv = toCsv;
  RO.toClipboardText = toClipboardText;
  if (typeof module === 'object' && module.exports) {
    module.exports = { formatCount, formatMultiple, reelUrl, toCsv, toClipboardText };
  }
})();
