// Orchestration. Wires the page readers (dom.js, interceptor.js) to the maths
// (lib/stats.js) and the two outputs (highlight.js on the grid, panel.js).
(() => {
  const RO = (globalThis.ReelOutliers = globalThis.ReelOutliers || {});
  if (RO.__started) return;

  const required = ['dom', 'analyze', 'extractReelsFromText', 'highlight', 'createPanel', 'createScanner', 'DEFAULT_SETTINGS'];
  const missing = required.filter((key) => !RO[key]);
  if (missing.length) {
    console.warn('[Reel Outliers] not started, missing modules:', missing.join(', '));
    return;
  }
  RO.__started = true;

  const SOURCE = RO.dom.MESSAGE_SOURCE || 'reel-outliers';
  const STORAGE_KEY = 'settings';
  const MAX_CACHED_RECORDS = 5000;
  const REFRESH_DELAY_MS = 150;
  const URL_POLL_MS = 400;

  const LIMITS = {
    viralMultiple: [2, 50],
    notableMultiple: [0, 20],
    scanTarget: [12, 600],
    minSample: [2, 50],
  };

  let settings = { ...RO.DEFAULT_SETTINGS };
  let context = { kind: 'other', username: null };
  let analysis = null;
  let hiddenByUser = false;
  let refreshTimer = null;
  let lastHref = location.href;
  let scan = { running: false, count: 0, target: settings.scanTarget, lastReason: null };

  // Every reel seen in an API response or embedded blob, any profile. Exact numbers.
  const recordCache = new Map();
  // Reels that have appeared as tiles on the current profile's Reels tab. Instagram
  // unmounts rows far from the viewport, so this remembers them after they scroll away.
  // `revealed`: the reveal has played once for this profile.
  let profile = { username: null, seen: new Map(), revealed: false };

  // ---------- settings ----------

  function sanitizeSettings(raw) {
    const out = { ...RO.DEFAULT_SETTINGS };
    if (!raw || typeof raw !== 'object') return out;
    for (const [key, [min, max]] of Object.entries(LIMITS)) {
      const value = Number(raw[key]);
      if (Number.isFinite(value)) out[key] = Math.min(max, Math.max(min, value));
    }
    out.scanTarget = Math.round(out.scanTarget);
    out.minSample = Math.round(out.minSample);
    if (typeof raw.dimOthers === 'boolean') out.dimOthers = raw.dimOthers;
    if (typeof raw.panelCollapsed === 'boolean') out.panelCollapsed = raw.panelCollapsed;
    if (typeof raw.showAll === 'boolean') out.showAll = raw.showAll;
    return out;
  }

  async function loadSettings() {
    try {
      const stored = await chrome.storage.local.get(STORAGE_KEY);
      settings = sanitizeSettings(stored && stored[STORAGE_KEY]);
    } catch (error) {
      settings = { ...RO.DEFAULT_SETTINGS };
    }
    scan = { ...scan, target: settings.scanTarget };
  }

  function saveSettings() {
    try {
      chrome.storage.local.set({ [STORAGE_KEY]: settings }).catch(() => {});
    } catch (error) {
      // Extension was reloaded while this tab stayed open. Keep working in memory.
    }
  }

  // ---------- collecting reels ----------

  function ingestText(text) {
    const records = RO.extractReelsFromText(text);
    if (!records.length) return false;
    for (const record of records) {
      recordCache.delete(record.code);
      recordCache.set(record.code, record);
    }
    while (recordCache.size > MAX_CACHED_RECORDS) {
      recordCache.delete(recordCache.keys().next().value);
    }
    return true;
  }

  function ingestEmbedded() {
    let found = false;
    for (const text of RO.dom.readEmbeddedPayloads(document)) {
      if (ingestText(text)) found = true;
    }
    return found;
  }

  function collectTiles() {
    const tiles = RO.dom.findTiles(document);
    for (const tile of tiles) {
      const known = profile.seen.get(tile.code);
      if (!known) profile.seen.set(tile.code, { code: tile.code, views: tile.views });
      else if (tile.views != null) known.views = tile.views;
    }
    return tiles;
  }

  function currentReels() {
    const reels = [];
    for (const seen of profile.seen.values()) {
      const exact = recordCache.get(seen.code);
      if (exact && exact.views != null) reels.push(exact);
      else {
        reels.push({
          code: seen.code,
          views: seen.views,
          likes: exact ? exact.likes : null,
          comments: exact ? exact.comments : null,
          pinned: exact ? exact.pinned : false,
          ownerId: exact ? exact.ownerId : null,
          exact: false,
        });
      }
    }
    return reels;
  }

  function countWithViews() {
    let count = 0;
    for (const reel of currentReels()) if (Number.isFinite(reel.views)) count += 1;
    return count;
  }

  // ---------- refresh loop ----------

  function resetProfile(username) {
    if (scanner.isRunning()) scanner.stop();
    profile = { username, seen: new Map(), revealed: false };
    scan = { running: false, count: 0, target: settings.scanTarget, lastReason: null };
    analysis = null;
  }

  function refresh() {
    refreshTimer = null;
    const next = RO.dom.getPageContext(location);

    // A reel opened over the grid reports kind 'other' with no username. Only a
    // different profile resets what has been collected.
    if (next.username && next.username !== profile.username) {
      resetProfile(next.username);
      ingestEmbedded();
    }
    context = next;

    if (context.kind === 'reels') {
      const tiles = collectTiles();
      analysis = RO.analyze(currentReels(), settings);
      RO.highlight.apply(tiles, analysis, settings);
      if (!scan.running) scan = { ...scan, count: analysis.count };
    } else {
      RO.highlight.clear();
    }
    renderPanel();
    // The first time this profile has enough reels to judge, play the reveal once.
    if (context.kind === 'reels' && analysis && analysis.sufficient && !profile.revealed && !scan.running) {
      playReveal();
    }
  }

  // The one orchestrated moment: grid sweep plus the panel joining in. Never
  // while a scan is scrolling the page, never on top of one already playing.
  function playReveal() {
    if (context.kind !== 'reels' || scan.running || !analysis || !analysis.sufficient) return;
    if (typeof RO.highlight.reveal !== 'function' || RO.highlight.isRevealing()) return;
    profile.revealed = true;
    const timing = RO.highlight.reveal();
    if (timing && typeof panel.reveal === 'function') panel.reveal(timing);
  }

  function renderPanel() {
    panel.render({
      context,
      analysis: context.kind === 'reels' ? analysis : null,
      settings,
      scan,
    });
  }

  function scheduleRefresh() {
    if (refreshTimer == null) refreshTimer = setTimeout(refresh, REFRESH_DELAY_MS);
  }

  // ---------- panel + scanner ----------

  const panel = RO.createPanel({
    onScan(target) {
      if (context.kind !== 'reels' || scanner.isRunning()) return;
      const wanted = sanitizeSettings({ ...settings, scanTarget: target }).scanTarget;
      if (wanted !== settings.scanTarget) {
        settings = { ...settings, scanTarget: wanted };
        saveSettings();
      }
      scan = { running: true, count: countWithViews(), target: wanted, lastReason: null };
      renderPanel();
      scanner.start(wanted).then((result) => {
        scan = { running: false, count: countWithViews(), target: wanted, lastReason: result.reason };
        refresh();
        playReveal();
      });
    },
    onStop() {
      scanner.stop();
    },
    onSettingsChange(patch) {
      settings = sanitizeSettings({ ...settings, ...patch });
      if (!scan.running) scan = { ...scan, target: settings.scanTarget };
      saveSettings();
      refresh();
    },
    onLocate(code) {
      RO.highlight.flash(code);
    },
    onFocusReel(code) {
      if (typeof RO.highlight.setFocus === 'function') RO.highlight.setFocus(code);
    },
    onReplay() {
      playReveal();
    },
  });

  const scanner = RO.createScanner({
    getCount() {
      collectTiles();
      return countWithViews();
    },
    onProgress(state) {
      if (!scan.running) return;
      scan = { ...scan, count: state.count };
      renderPanel();
    },
  });

  // ---------- wiring ----------

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.source !== SOURCE || data.type !== 'payload' || typeof data.text !== 'string') return;
    if (ingestText(data.text)) scheduleRefresh();
  });

  try {
    chrome.runtime.onMessage.addListener((message) => {
      if (!message || message.type !== 'reel-outliers:toggle-panel') return;
      hiddenByUser = !hiddenByUser;
      panel.setVisible(!hiddenByUser);
      if (!hiddenByUser) refresh();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[STORAGE_KEY]) return;
      const incoming = sanitizeSettings(changes[STORAGE_KEY].newValue);
      if (JSON.stringify(incoming) === JSON.stringify(settings)) return;
      settings = incoming;
      scheduleRefresh();
    });
  } catch (error) {
    // No extension APIs (stale context). The page-level features still work.
  }

  loadSettings().then(() => {
    ingestEmbedded();
    // Ask the MAIN-world interceptor to replay anything it saw before we loaded.
    window.postMessage({ source: SOURCE, type: 'ready' }, location.origin);

    new MutationObserver(scheduleRefresh).observe(document.documentElement, { childList: true, subtree: true });

    // Instagram is a single-page app: watch for client-side navigation.
    setInterval(() => {
      if (location.href === lastHref) return;
      lastHref = location.href;
      scheduleRefresh();
    }, URL_POLL_MS);

    refresh();
  });
})();
