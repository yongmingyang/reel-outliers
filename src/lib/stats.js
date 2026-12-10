// Typical views (median), average, and viral / notable tiers.
(() => {
  const RO = (globalThis.ReelOutliers = globalThis.ReelOutliers || {});

  const DEFAULT_SETTINGS = Object.freeze({
    viralMultiple: 10,
    notableMultiple: 3, // 0 disables the notable tier
    scanTarget: 60,
    dimOthers: false,
    minSample: 5, // fewer reels than this: show stats, flag nothing
    panelCollapsed: false,
    showAll: false, // x-ray: show every reel's multiple on the grid
  });

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

  // Fill missing or invalid fields from DEFAULT_SETTINGS. Never throws.
  function normalizeSettings(settings) {
    const s = settings && typeof settings === 'object' ? settings : {};
    const pick = (key, ok) => (ok(s[key]) ? s[key] : DEFAULT_SETTINGS[key]);
    return {
      viralMultiple: pick('viralMultiple', (v) => isNum(v) && v > 0),
      notableMultiple: pick('notableMultiple', (v) => isNum(v) && v >= 0),
      scanTarget: pick('scanTarget', (v) => isNum(v) && v > 0),
      dimOthers: pick('dimOthers', (v) => typeof v === 'boolean'),
      minSample: pick('minSample', (v) => isNum(v) && v >= 0),
      panelCollapsed: pick('panelCollapsed', (v) => typeof v === 'boolean'),
      showAll: pick('showAll', (v) => typeof v === 'boolean'),
    };
  }

  function mean(nums) {
    const xs = (Array.isArray(nums) ? nums : []).filter(isNum);
    if (!xs.length) return null;
    let sum = 0;
    for (const x of xs) sum += x;
    return sum / xs.length;
  }

  function median(nums) {
    const xs = (Array.isArray(nums) ? nums : []).filter(isNum).sort((a, b) => a - b);
    if (!xs.length) return null;
    const mid = xs.length >> 1;
    return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
  }

  function analyze(reels, settings) {
    const s = normalizeSettings(settings);
    const valid = (Array.isArray(reels) ? reels : []).filter((r) => r && typeof r === 'object' && isNum(r.views));
    const views = valid.map((r) => r.views);
    const count = valid.length;
    const sufficient = count >= s.minSample;
    const med = median(views);
    const usable = med !== null && med > 0;
    const notableOn = s.notableMultiple > 0 && s.notableMultiple < s.viralMultiple;
    const viralThreshold = usable ? med * s.viralMultiple : null;
    const notableThreshold = usable && notableOn ? med * s.notableMultiple : null;

    const rows = valid.map((r) => {
      let tier = 'normal';
      if (sufficient && usable) {
        if (r.views >= viralThreshold) tier = 'viral';
        else if (notableOn && r.views >= notableThreshold) tier = 'notable';
      }
      return { ...r, multiple: usable ? r.views / med : null, tier };
    });

    const outliers = rows.filter((r) => r.tier !== 'normal').sort((a, b) => b.views - a.views);
    const byCode = new Map();
    for (const row of rows) if (!byCode.has(row.code)) byCode.set(row.code, row);

    return {
      count,
      sufficient,
      mean: mean(views),
      median: med,
      max: count ? views.reduce((a, b) => (b > a ? b : a)) : null,
      viralThreshold,
      notableThreshold,
      rows,
      outliers,
      byCode,
    };
  }

  RO.DEFAULT_SETTINGS = DEFAULT_SETTINGS;
  RO.normalizeSettings = normalizeSettings;
  RO.mean = mean;
  RO.median = median;
  RO.analyze = analyze;
  if (typeof module === 'object' && module.exports) {
    module.exports = { DEFAULT_SETTINGS, normalizeSettings, mean, median, analyze };
  }
})();
