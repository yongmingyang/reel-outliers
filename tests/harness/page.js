// Harness: the mock page's own behaviour (plays the part of Instagram's JS).
// - IntersectionObserver sentinel lazy-loads 12 more reels per XHR POST to /graphql/query
// - clicking a reel tile shows a toast instead of navigating
// - a fixed button stands in for the extension's toolbar icon
(function () {
  'use strict';
  const cfgEl = document.getElementById('harness-config');
  const cfg = cfgEl ? JSON.parse(cfgEl.textContent) : {};
  const shared = window.__harnessShared;

  // ---- toast ---------------------------------------------------------------
  let toastTimer = null;
  function toast(text) {
    let el = document.getElementById('harness-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'harness-toast';
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.style.opacity = '0'), 1800);
  }

  document.addEventListener('click', (event) => {
    const a = event.target && event.target.closest && event.target.closest('main a[href*="/reel/"], main a[href*="/p/"]');
    if (!a) return;
    event.preventDefault();
    const m = /\/(?:reel|p)\/([A-Za-z0-9_-]+)/.exec(a.getAttribute('href') || '');
    toast('Opened ' + (m ? m[1] : '?') + ' (navigation disabled in the harness)');
  });

  // ---- toolbar icon stand-in -------------------------------------------------
  const btn = document.createElement('button');
  btn.id = 'harness-toggle';
  btn.type = 'button';
  btn.textContent = 'Toolbar icon: toggle panel';
  btn.addEventListener('click', () => window.__harness && window.__harness.togglePanel());
  document.body.appendChild(btn);

  // A decoy API call through fetch, without play_count: the interceptor must ignore it.
  try {
    fetch('/api/v1/web/decoy/', { credentials: 'same-origin' }).catch(() => {});
  } catch (_) { /* ignore */ }

  // ---- lazy loader -----------------------------------------------------------
  if (cfg.kind !== 'reels') return;
  const grid = document.getElementById('reels-grid');
  const sentinel = document.getElementById('reels-sentinel');
  const status = document.getElementById('reels-status');
  let cursor = cfg.endCursor;
  let hasNext = cfg.hasNext;
  let loading = false;

  function nearBottom() {
    const r = sentinel.getBoundingClientRect();
    return r.top < window.innerHeight + 300;
  }

  function load() {
    if (loading || !hasNext) return;
    loading = true;
    status.textContent = 'Loading…';
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/graphql/query');
    xhr.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded');
    xhr.addEventListener('load', () => {
      loading = false;
      status.textContent = '';
      try {
        const json = JSON.parse(xhr.responseText);
        const conn = json.data.xig_user_by_username.polaris_clips_connection;
        const html = conn.edges.map((e) => shared.tileHtml(e.node, cfg.username, cfg.locale, cfg.cls)).join('');
        grid.insertAdjacentHTML('beforeend', html);
        hasNext = conn.page_info.has_next_page;
        cursor = conn.page_info.end_cursor;
        if (!hasNext) status.textContent = 'No more reels';
      } catch (err) {
        status.textContent = 'Load failed';
        console.error('[harness] load failed', err);
        return;
      }
      // Like Instagram, keep going if the sentinel is still on screen.
      if (hasNext && nearBottom()) setTimeout(load, 50);
    });
    xhr.addEventListener('error', () => {
      loading = false;
      status.textContent = 'Load failed';
    });
    const variables = { username: cfg.username, after: cursor, first: 12, total: cfg.total, viral: cfg.viral };
    xhr.send('doc_id=' + encodeURIComponent(cfg.docId) + '&variables=' + encodeURIComponent(JSON.stringify(variables)));
  }

  const io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) load();
    },
    { rootMargin: '0px 0px 300px 0px' }
  );
  io.observe(sentinel);
  if (!hasNext) status.textContent = 'No more reels';
})();
