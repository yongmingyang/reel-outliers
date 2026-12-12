#!/usr/bin/env node
// Harness: zero-dependency mock of Instagram's Reels tab, with the extension's
// content scripts injected the way Chrome would inject them.
//   node tests/harness/server.js      (or: npm run harness)
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const data = require('./data.js');
const shared = require('./shared.js');

const PORT = Number(process.env.PORT) || 8787;
const HOST = '127.0.0.1';
const REPO = path.resolve(__dirname, '..', '..');
const MANIFEST = path.join(REPO, 'manifest.json');
const PAGE_SIZE = 12;
const DOC_ID = '8845758582119845';
const USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/;
const RESERVED = new Set([
  'explore', 'reels', 'reel', 'p', 'tv', 'direct', 'accounts', 'stories', 'about', 'legal',
  'developer', 'web', 'challenge', 'emails', 'graphql', 'api', 'static', 'privacy', 'press',
  'directory', 'lite', 'session', 'oauth', 'ads', 'create', 'your_activity', 'archive',
  'notifications', 'src', 'icons', '__harness',
]);
const TYPES = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.html': 'text/html; charset=utf-8',
};
// Files under tests/harness/ the mock page loads (the page's "own" JS).
const HARNESS_FILES = { '/__harness/shared.js': 'shared.js', '/__harness/page.js': 'page.js' };

// ---------------------------------------------------------------------------
// helpers

function send(res, status, body, type, extra) {
  res.writeHead(status, Object.assign({ 'Content-Type': type || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, extra || {}));
  res.end(body);
}

function notFound(res, msg) {
  send(res, 404, msg || 'Not found');
}

const esc = shared.esc;

// JSON that is safe inside <script type="application/json">.
function scriptJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16));
}

function readManifest() {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  } catch (err) {
    console.warn('[harness] cannot read manifest.json:', err.message);
    return null;
  }
}

// Map of tile/page roles to obfuscated, per-request class names
// ("x1lliihq x5yr21d ..."). Styles key off the first class of each role, so
// they change on every load and nobody can select on them.
function classMap() {
  const rnd = () => 'x' + Math.random().toString(36).slice(2, 9);
  const roles = [
    'cell', 'anchor', 'thumb', 'overlays', 'hover', 'hoverInner', 'hoverRow', 'ul', 'li', 'outer', 'num', 'icon',
    'views', 'viewsInner', 'viewsRow', 'viewsFlex', 'svgWrap', 'svg', 'grid', 'tabs', 'tab', 'tabActive',
    'header', 'avatar', 'stats', 'nav', 'post',
  ];
  const map = {};
  for (const r of roles) {
    const n = 2 + Math.floor(Math.random() * 3);
    const parts = [];
    for (let i = 0; i < n; i++) parts.push(rnd());
    map[r] = parts.join(' ');
  }
  return map;
}

function first(cls, role) {
  return '.' + cls[role].split(' ')[0];
}

function opts(url) {
  const q = url.searchParams;
  let total = q.has('total') ? parseInt(q.get('total'), 10) : 90;
  if (!isFinite(total) || total < 0) total = 90;
  total = Math.min(total, 1000);
  const viral = q.get('viral') !== '0';
  const locale = q.get('locale') === 'de' ? 'de' : 'en';
  return { total, viral, locale };
}

function qs(o) {
  const parts = [];
  if (o.total !== 90) parts.push('total=' + o.total);
  if (!o.viral) parts.push('viral=0');
  if (o.locale !== 'en') parts.push('locale=' + o.locale);
  return parts.length ? '?' + parts.join('&') : '';
}

// ---------------------------------------------------------------------------
// extension injection

const SHIM = `
(function () {
  'use strict';
  var PREFIX = 'ro-harness:';
  var chrome = (window.chrome = window.chrome || {});
  var changeListeners = [];
  var messageListeners = [];

  function readAll() {
    var out = {};
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf(PREFIX) === 0) {
        try { out[k.slice(PREFIX.length)] = JSON.parse(localStorage.getItem(k)); } catch (e) {}
      }
    }
    return out;
  }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function done(result, cb) {
    if (typeof cb === 'function') setTimeout(function () { cb(result); }, 0);
    return Promise.resolve(result);
  }
  function notify(changes) {
    if (!Object.keys(changes).length) return;
    setTimeout(function () {
      changeListeners.slice().forEach(function (fn) { try { fn(changes, 'local'); } catch (e) { console.error(e); } });
    }, 0);
  }

  var local = {
    get: function (keys, cb) {
      if (typeof keys === 'function') { cb = keys; keys = null; }
      var all = readAll();
      var out = {};
      if (keys == null) out = all;
      else if (typeof keys === 'string') { if (keys in all) out[keys] = all[keys]; }
      else if (Array.isArray(keys)) keys.forEach(function (k) { if (k in all) out[k] = all[k]; });
      else if (typeof keys === 'object') Object.keys(keys).forEach(function (k) { out[k] = k in all ? all[k] : clone(keys[k]); });
      return done(clone(out), cb);
    },
    set: function (items, cb) {
      var all = readAll();
      var changes = {};
      Object.keys(items || {}).forEach(function (k) {
        var nv = clone(items[k]);
        localStorage.setItem(PREFIX + k, JSON.stringify(nv));
        changes[k] = { oldValue: all[k], newValue: nv };
      });
      notify(changes);
      return done(undefined, cb);
    },
    remove: function (keys, cb) {
      var all = readAll();
      var changes = {};
      [].concat(keys).forEach(function (k) {
        if (k in all) { changes[k] = { oldValue: all[k] }; localStorage.removeItem(PREFIX + k); }
      });
      notify(changes);
      return done(undefined, cb);
    },
    clear: function (cb) { return local.remove(Object.keys(readAll()), cb); }
  };

  function listenerSet(list) {
    return {
      addListener: function (fn) { if (typeof fn === 'function' && list.indexOf(fn) === -1) list.push(fn); },
      removeListener: function (fn) { var i = list.indexOf(fn); if (i !== -1) list.splice(i, 1); },
      hasListener: function (fn) { return list.indexOf(fn) !== -1; }
    };
  }

  chrome.storage = { local: local, onChanged: listenerSet(changeListeners) };
  chrome.runtime = chrome.runtime || {};
  chrome.runtime.id = 'reel-outliers-harness';
  chrome.runtime.onMessage = listenerSet(messageListeners);
  chrome.runtime.getURL = function (p) { return location.origin + '/' + String(p).replace(/^\\//, ''); };

  window.__harness = {
    togglePanel: function () {
      var msg = { type: 'reel-outliers:toggle-panel' };
      messageListeners.slice().forEach(function (fn) {
        try { fn(msg, { id: chrome.runtime.id }, function () {}); } catch (e) { console.error(e); }
      });
      return messageListeners.length;
    },
    clearStorage: function () { return local.clear(); }
  };
})();
`;

function injection(manifest) {
  const head = [];
  const css = [];
  const body = [];
  const scripts = (manifest && manifest.content_scripts) || [];
  for (const cs of scripts) {
    const early = cs.run_at === 'document_start';
    for (const js of cs.js || []) {
      const tag = '<script src="/' + esc(js) + '"></script>';
      (early ? head : body).push(tag);
    }
    for (const c of cs.css || []) css.push('<link rel="stylesheet" href="/' + esc(c) + '">');
  }
  if (!manifest) head.push('<!-- harness: manifest.json unreadable, extension not injected -->');
  return {
    head: head.join('\n'),
    // Chrome injects content-script CSS before the DOM is built.
    css: css.join('\n'),
    body: '<script>' + SHIM + '</script>\n' + body.join('\n'),
  };
}

// ---------------------------------------------------------------------------
// pages

function pageCss(cls) {
  const f = (r) => first(cls, r);
  return `
*{box-sizing:border-box}
body{margin:0;font:14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:#fff;color:#000}
${f('nav')}{position:fixed;left:0;top:0;bottom:0;width:72px;border-right:1px solid #dbdbdb;display:flex;flex-direction:column;align-items:center;gap:22px;padding-top:28px;background:#fff;z-index:2}
${f('nav')} a{color:#000;text-decoration:none;font-size:11px}
main{margin-left:72px;padding:30px 20px 80px;display:flex;justify-content:center}
.wrap{width:100%;max-width:935px}
${f('header')}{display:flex;gap:80px;align-items:center;padding:0 40px 44px}
${f('avatar')}{width:150px;height:150px;border-radius:50%;flex:none}
${f('header')} h2{font-size:20px;font-weight:400;margin:0 0 18px}
${f('stats')}{display:flex;gap:40px;margin:0 0 16px;padding:0;list-style:none}
${f('header')} a{color:#00376b;text-decoration:none}
${f('tabs')}{display:flex;justify-content:center;gap:60px;border-top:1px solid #dbdbdb}
${f('tab')}{padding:16px 0;font-size:12px;font-weight:600;letter-spacing:1px;text-transform:uppercase;color:#737373;text-decoration:none;border-top:1px solid transparent;margin-top:-1px}
${f('tabActive')}{color:#000;border-top-color:#000}
${f('grid')}{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}
${f('grid')}.photos{grid-template-columns:repeat(3,1fr)}
${f('post')}{display:block;aspect-ratio:1/1}
${f('cell')}{position:relative;aspect-ratio:9/16;overflow:hidden;background:#efefef}
${f('anchor')}{position:static;display:block;color:#fff;text-decoration:none}
/* As on Instagram: the thumbnail is an in-flow block that gives the (inline, static) anchor its size. */
${f('thumb')}{position:relative;display:block;width:100%;aspect-ratio:9/16}
${f('hover')}{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.3);opacity:0;transition:opacity .1s}
${f('cell')}:hover ${f('hover')}{opacity:1}
${f('ul')}{display:flex;gap:28px;list-style:none;margin:0;padding:0;font-weight:700;font-size:16px}
${f('li')}{display:flex;align-items:center;gap:6px}
${f('views')}{position:absolute;left:10px;bottom:10px;font-weight:600;text-shadow:0 0 4px rgba(0,0,0,.5)}
${f('viewsFlex')}{display:flex;align-items:center;gap:6px}
${f('svgWrap')}{display:flex}
#reels-sentinel{height:1px}
#reels-status{text-align:center;color:#737373;padding:24px;min-height:70px}
#harness-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#262626;color:#fff;padding:10px 16px;border-radius:8px;opacity:0;transition:opacity .2s;pointer-events:none;z-index:2147483646}
#harness-toggle{position:fixed;left:84px;bottom:16px;z-index:2147483645;font:12px sans-serif;padding:6px 10px;border-radius:6px;border:1px solid #999;background:#fafafa;cursor:pointer}
.harness-note{font-size:12px;color:#737373;margin-top:8px}
`;
}

function layout({ title, lang, cls, inj, bodyHtml, config, head }) {
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
${inj.head}
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${inj.css}
<style>${pageCss(cls)}</style>
${head || ''}
</head>
<body>
${navHtml(cls, config.username)}
${bodyHtml}
<script type="application/json" id="harness-config">${scriptJson(config)}</script>
<script src="/__harness/shared.js"></script>
<script src="/__harness/page.js"></script>
${inj.body}
</body>
</html>`;
}

function navHtml(cls, username) {
  return `<nav class="${cls.nav}" role="navigation">
  <a href="/">Home</a><a href="/explore/">Explore</a><a href="/reels/">Reels</a><a href="/direct/inbox/">Messages</a>
  <a href="/${esc(username)}/reel/NAVSKIP0001/">Suggested</a>
  <a href="/${esc(username)}/">Profile</a>
</nav>`;
}

function headerHtml(cls, d, locale, o) {
  const u = esc(d.username);
  const L = locale === 'de'
    ? { posts: 'Beiträge', followers: 'Follower', following: 'Gefolgt' }
    : { posts: 'posts', followers: 'followers', following: 'following' };
  const n = (x) => esc(shared.formatCount(x, locale));
  const followers = Math.round(d.baseMedian * 37);
  const latest = d.reels.length ? '<a href="/' + u + '/reel/HDRSKIP0001/">Latest drop</a> · ' : '';
  return `<header class="${cls.header}">
  <div class="${cls.avatar}" style="background-image:${esc(shared.gradient(d.username))}"></div>
  <section>
    <h2>${u}</h2>
    <ul class="${cls.stats}"><li><b>${n(d.total)}</b> ${L.posts}</li><li><b>${n(followers)}</b> ${L.followers}</li><li><b>${n(412)}</b> ${L.following}</li></ul>
    <div>Mock profile for Reel Outliers. ${latest}<a href="/api/debug/${u}${qs(o)}">ground truth</a></div>
    <div class="harness-note">Harness: median ≈ ${n(d.median || 0)} views, ${d.reels.filter((r) => r.planted === 'viral').length} viral and ${d.reels.filter((r) => r.planted === 'notable').length} notable planted (${o.viral ? 'viral on' : 'viral=0'}, total=${d.total}, locale=${locale}).</div>
  </section>
</header>`;
}

function tabsHtml(cls, username, active, o, locale) {
  const u = esc(username);
  const q = qs(o);
  const L = locale === 'de' ? ['Beiträge', 'Reels', 'Markiert'] : ['Posts', 'Reels', 'Tagged'];
  const tab = (href, label, on) => `<a class="${cls.tab}${on ? ' ' + cls.tabActive : ''}" href="${href}" role="tab" aria-selected="${on}">${label}</a>`;
  return `<div class="${cls.tabs}" role="tablist">
  ${tab('/' + u + '/' + q, L[0], active === 'posts')}
  ${tab('/' + u + '/reels/' + q, L[1], active === 'reels')}
  ${tab('/' + u + '/tagged/' + q, L[2], active === 'tagged')}
</div>`;
}

// The real page ships several JSON blobs; only one carries reels.
function decoyBlobs(d) {
  const blobs = [
    { require: [['ScheduledServerJS', 'handle', null, [{ __bbox: { define: [['SiteData', [], { server_revision: 1019999999, client_revision: 1019999999, push_phase: 'C3' }, 317]] } }]]] },
    { require: [['ScheduledServerJS', 'handle', null, [{ __bbox: { require: [['PolarisProfilePageContentQuery', 'next', [], [{ __bbox: { result: { data: { user: { pk: d.userPk, username: d.username, full_name: d.username, is_private: false, follower_count: Math.round(d.baseMedian * 37), media_count: d.total } } } } }]]] } }]]] },
    { require: [['ScheduledServerJS', 'handle', null, [{ __bbox: { define: [['LSD', [], { token: 'AVq' + d.userPk }, 323]] } }]]] },
  ];
  return blobs.map((b) => `<script type="application/json" data-content-len="${JSON.stringify(b).length}" data-sjs>${scriptJson(b)}</script>`).join('\n');
}

function reelsBlob(d, conn) {
  const blob = {
    require: [['ScheduledServerJS', 'handle', null, [{
      __bbox: {
        require: [['RelayPrefetchedStreamCache', 'next', [], [
          'adp_PolarisProfileReelsTabContentQuery_' + DOC_ID,
          { __bbox: { complete: true, result: { data: { xig_user_by_username: { pk: d.userPk, username: d.username, polaris_clips_connection: conn } }, extensions: { is_final: true } } } },
        ]]],
      },
    }]]],
  };
  return `<script type="application/json" data-content-len="${JSON.stringify(blob).length}" data-sjs>${scriptJson(blob)}</script>`;
}

function reelsPage(username, o) {
  const d = data.generate(username, o);
  const cls = classMap();
  const conn = data.connection(d, 0, PAGE_SIZE);
  const tiles = conn.edges.map((e) => shared.tileHtml(e.node, username, o.locale, cls)).join('');
  const config = {
    kind: 'reels', username, locale: o.locale, total: o.total, viral: o.viral, docId: DOC_ID, cls,
    endCursor: conn.page_info.end_cursor, hasNext: conn.page_info.has_next_page,
  };
  const body = `<main role="main"><div class="wrap">
${decoyBlobs(d)}
${reelsBlob(d, conn)}
${headerHtml(cls, d, o.locale, o)}
${tabsHtml(cls, username, 'reels', o, o.locale)}
<div class="${cls.grid}" id="reels-grid">${tiles}</div>
<div id="reels-sentinel"></div>
<div id="reels-status"></div>
</div></main>`;
  return layout({ title: `${username} (@${username}) • Instagram reels`, lang: o.locale, cls, inj: injection(readManifest()), bodyHtml: body, config });
}

function profilePage(username, o, active) {
  const d = data.generate(username, o);
  const cls = classMap();
  const posts = [];
  for (let i = 0; i < 12; i++) {
    const code = 'C' + String(data.hash(username + ':post:' + i)).padStart(10, '0');
    posts.push(`<a class="${cls.post}" href="/${esc(username)}/p/${code}/" style="background-image:${esc(shared.gradient(code))}"></a>`);
  }
  const body = `<main role="main"><div class="wrap">
${decoyBlobs(d)}
${headerHtml(cls, d, o.locale, o)}
${tabsHtml(cls, username, active, o, o.locale)}
<div class="${cls.grid} photos">${posts.join('')}</div>
</div></main>`;
  return layout({ title: `${username} (@${username}) • Instagram photos and videos`, lang: o.locale, cls, inj: injection(readManifest()), bodyHtml: body, config: { kind: 'profile', username, locale: o.locale } });
}

function singleReelPage(username, code, o) {
  const cls = classMap();
  const body = `<main role="main"><div class="wrap"><div role="dialog" aria-label="Reel">
<p>Single reel <b>${esc(code)}</b> by <a href="/${esc(username)}/reels/${qs(o)}">@${esc(username)}</a> (page kind "other").</p>
</div></div></main>`;
  return layout({ title: 'Instagram', lang: o.locale, cls, inj: injection(readManifest()), bodyHtml: body, config: { kind: 'other', username, locale: o.locale } });
}

function indexPage() {
  const links = [
    '/natgeo/reels/', '/natgeo/', '/natgeo/reels/?viral=0', '/natgeo/reels/?total=4', '/natgeo/reels/?locale=de',
    '/smallcreator/reels/?total=30', '/api/debug/natgeo',
  ];
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Reel Outliers harness</title>
<style>body{font:15px/1.6 sans-serif;max-width:640px;margin:40px auto}</style></head><body>
<h1>Reel Outliers harness</h1><p>Any username works. Data is deterministic per username.</p>
<ul>${links.map((l) => `<li><a href="${l}">${l}</a></li>`).join('')}</ul>
<p>In the page: <code>__harness.togglePanel()</code> mimics the toolbar icon.</p></body></html>`;
}

// ---------------------------------------------------------------------------
// handlers

function serveFile(res, rel, baseDir) {
  const base = baseDir || REPO;
  let decoded;
  try {
    decoded = decodeURIComponent(rel);
  } catch (_) {
    return notFound(res);
  }
  if (decoded.indexOf('\0') !== -1) return notFound(res);
  const file = path.resolve(base, '.' + path.sep + decoded);
  if (file !== base && !file.startsWith(base + path.sep)) return notFound(res);
  if (path.relative(base, file).split(path.sep).some((seg) => seg.startsWith('.'))) return notFound(res);
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return notFound(res, 'Not found: ' + rel);
    fs.readFile(file, (err2, buf) => {
      if (err2) return notFound(res);
      send(res, 200, buf, TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
    });
  });
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function graphql(req, res) {
  let vars = {};
  try {
    const raw = await readBody(req, 64 * 1024);
    const type = String(req.headers['content-type'] || '');
    if (type.includes('application/json')) {
      const j = JSON.parse(raw || '{}');
      vars = typeof j.variables === 'string' ? JSON.parse(j.variables) : j.variables || {};
    } else {
      const p = new URLSearchParams(raw);
      vars = JSON.parse(p.get('variables') || '{}');
    }
  } catch (_) {
    return send(res, 400, JSON.stringify({ status: 'fail', message: 'bad request' }), TYPES['.json']);
  }
  const username = String(vars.username || '');
  if (!USERNAME_RE.test(username)) return send(res, 400, JSON.stringify({ status: 'fail', message: 'bad username' }), TYPES['.json']);
  let total = parseInt(vars.total, 10);
  if (!isFinite(total) || total < 0) total = 90;
  const o = { total: Math.min(total, 1000), viral: vars.viral !== false && vars.viral !== 0 && vars.viral !== '0' };
  const d = data.generate(username, o);
  const offset = data.decodeCursor(vars.after);
  const firstN = Math.max(1, Math.min(50, parseInt(vars.first, 10) || PAGE_SIZE));
  const conn = data.connection(d, offset, firstN);
  const body = JSON.stringify({
    data: { xig_user_by_username: { pk: d.userPk, username, polaris_clips_connection: conn } },
    extensions: { is_final: true },
    status: 'ok',
  });
  setTimeout(() => send(res, 200, body, TYPES['.json']), 300 + Math.random() * 300);
}

function debug(res, username, o) {
  const d = data.generate(username, o);
  const viralT = d.median * 10;
  const notableT = d.median * 3;
  const reels = d.reels.map((r, i) => ({
    index: i,
    code: r.code,
    views: r.play_count,
    likes: r.like_count,
    comments: r.comment_count,
    pinned: r.clips_tab_pinned_user_ids.length > 0,
    multiple: d.median ? Math.round((r.play_count / d.median) * 100) / 100 : null,
    tier: r.play_count >= viralT ? 'viral' : r.play_count >= notableT ? 'notable' : 'normal',
    planted: r.planted,
    tileText: shared.formatCount(r.play_count, o.locale),
  }));
  const outliers = reels.filter((r) => r.tier !== 'normal').sort((a, b) => b.views - a.views);
  send(res, 200, JSON.stringify({
    username, userPk: d.userPk, total: d.total, viral: d.viral, locale: o.locale,
    median: d.median, mean: d.mean, viralThreshold: viralT, notableThreshold: notableT,
    outliers, reels,
  }, null, 2), TYPES['.json']);
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://' + HOST);
  const p = url.pathname;
  const method = req.method;

  if (method === 'POST' && (p === '/graphql/query' || p === '/graphql/query/' || p === '/api/graphql')) return graphql(req, res);
  if (method !== 'GET' && method !== 'HEAD') return send(res, 405, 'Method not allowed');

  if (p === '/') return send(res, 200, indexPage(), TYPES['.html']);
  if (HARNESS_FILES[p]) return serveFile(res, HARNESS_FILES[p], __dirname);
  if (p.startsWith('/src/') || p.startsWith('/icons/') || p.startsWith('/skins/')) return serveFile(res, p.slice(1));
  if (p === '/api/v1/web/decoy/') return send(res, 200, JSON.stringify({ status: 'ok', items: [] }), TYPES['.json']);

  let m = /^\/api\/debug\/([^/]+)\/?$/.exec(p);
  if (m) {
    if (!USERNAME_RE.test(m[1])) return notFound(res);
    return debug(res, m[1], opts(url));
  }

  const segs = p.split('/').filter(Boolean);
  const user = segs[0];
  if (!user || !USERNAME_RE.test(user) || RESERVED.has(user.toLowerCase())) return notFound(res);
  const o = opts(url);
  if (segs.length === 1) return send(res, 200, profilePage(user, o, 'posts'), TYPES['.html']);
  if (segs.length === 2 && segs[1] === 'reels') return send(res, 200, reelsPage(user, o), TYPES['.html']);
  if (segs.length === 2 && ['tagged', 'reposts', 'saved'].includes(segs[1])) return send(res, 200, profilePage(user, o, segs[1]), TYPES['.html']);
  if (segs.length === 3 && (segs[1] === 'reel' || segs[1] === 'p') && /^[A-Za-z0-9_-]+$/.test(segs[2])) {
    return send(res, 200, singleReelPage(user, segs[2], o), TYPES['.html']);
  }
  return notFound(res);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error('[harness]', err);
    if (!res.headersSent) send(res, 500, 'Internal error');
    else res.end();
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Reel Outliers harness on http://${HOST === '127.0.0.1' ? 'localhost' : HOST}:${PORT}/natgeo/reels/`);
});
