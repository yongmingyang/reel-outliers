#!/usr/bin/env node
// End-to-end check: runs the real extension scripts against the mock Instagram
// harness in headless Chrome and compares what gets flagged with the harness's
// ground truth. Zero dependencies: talks to Chrome over the DevTools protocol
// using Node's built-in WebSocket.
//
//   npm run e2e
//   CHROME_PATH=/path/to/chrome E2E_SHOTS=/some/dir npm run e2e
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const PORT = Number(process.env.E2E_PORT || 8799);
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME =
  process.env.CHROME_PATH ||
  ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const SHOTS = process.env.E2E_SHOTS || null;
const DEFAULTS = { viralMultiple: 10, notableMultiple: 3, minSample: 5 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${ok || detail === undefined ? '' : `\n        ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
}

// ---------- expectations from ground truth ----------

function median(nums) {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function expectedTiers(truthReels, codes, settings = DEFAULTS) {
  const byCode = new Map(truthReels.map((r) => [r.code, r]));
  const loaded = codes.map((code) => byCode.get(code)).filter(Boolean);
  const out = new Map(loaded.map((r) => [r.code, null]));
  if (loaded.length < settings.minSample) return out;
  const mid = median(loaded.map((r) => r.views));
  for (const r of loaded) {
    if (r.views >= mid * settings.viralMultiple) out.set(r.code, 'viral');
    else if (settings.notableMultiple > 0 && r.views >= mid * settings.notableMultiple) out.set(r.code, 'notable');
  }
  return out;
}

function compareTiers(probe, truthReels, settings) {
  const expected = expectedTiers(truthReels, probe.tiles.map((t) => t.code), settings);
  const wrong = probe.tiles.filter((t) => (expected.get(t.code) || null) !== t.tier).map((t) => ({ code: t.code, got: t.tier, want: expected.get(t.code) }));
  const flagged = [...expected.values()].filter(Boolean).length;
  return { wrong, flagged, expected };
}

// ---------- minimal DevTools client ----------

async function launchChrome() {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reel-outliers-e2e-'));
  const child = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profileDir}`, '--remote-debugging-port=0', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('Chrome did not report a DevTools port')), 20000);
    child.stderr.on('data', (chunk) => {
      buffer += chunk;
      const match = buffer.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    child.on('exit', () => reject(new Error('Chrome exited early')));
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('Could not connect to Chrome'));
  });
  let nextId = 1;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (!message.id || !pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);

  const page = {
    async evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    },
    async goto(url) {
      await send('Page.navigate', { url }, sessionId);
      await page.waitFor('document.readyState === "complete" && !!window.ReelOutliers && window.ReelOutliers.__started === true', 10000, `load ${url}`);
      await sleep(600); // let the first debounced refresh land
    },
    async waitFor(expression, timeoutMs, label) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        try {
          if (await page.evaluate(`!!(${expression})`)) return true;
        } catch (error) {
          // page mid-navigation
        }
        await sleep(150);
      }
      throw new Error(`timed out waiting for: ${label || expression}`);
    },
    async screenshot(name) {
      if (!SHOTS) return;
      const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
      fs.mkdirSync(SHOTS, { recursive: true });
      fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
    },
  };
  const close = () => {
    try {
      ws.close();
    } catch (error) {}
    child.kill();
    fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 3 });
  };
  return { page, close };
}

const PROBE = `(() => {
  const RO = window.ReelOutliers;
  const tiles = RO.dom.findTiles(document);
  const host = document.querySelector('reel-outliers-panel');
  const root = host && host.shadowRoot;
  const text = root ? [...root.children].filter((e) => e.tagName !== 'STYLE').map((e) => e.innerText || '').join(' ').replace(/\\s+/g, ' ').trim() : '';
  return {
    context: RO.dom.getPageContext(location),
    tiles: tiles.map((t) => ({ code: t.code, views: t.views, tier: t.anchor.getAttribute('data-ro-tier'), badge: t.anchor.querySelector('.ro-badge') ? t.anchor.querySelector('.ro-badge').textContent : null })),
    strayMarks: [...document.querySelectorAll('nav [data-ro-tier], header [data-ro-tier]')].length,
    decoyOpacity: [...document.querySelectorAll('nav a[href*="/reel/"], header a[href*="/reel/"]')].map((a) => getComputedStyle(a).opacity),
    panelShown: !!host && getComputedStyle(host).display !== 'none' && host.getBoundingClientRect().height > 0,
    panelText: text,
    listRows: root ? root.querySelectorAll('button.locate').length : 0,
    scrollY: Math.round(window.scrollY),
    dim: document.documentElement.hasAttribute('data-ro-dim'),
  };
})()`;

const PANEL = `document.querySelector('reel-outliers-panel').shadowRoot`;

// ---------- scenarios ----------

async function run() {
  if (!CHROME) throw new Error('Chrome not found. Set CHROME_PATH.');
  const server = spawn(process.execPath, [path.join(ROOT, 'tests', 'harness', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  let browser;
  try {
    for (let i = 0; i < 40; i++) {
      try {
        if ((await fetch(`${BASE}/api/debug/natgeo`)).ok) break;
      } catch (error) {}
      await sleep(100);
    }
    const truth = await (await fetch(`${BASE}/api/debug/natgeo`)).json();
    browser = await launchChrome();
    const { page } = browser;
    await page.goto(`${BASE}/natgeo/reels/`);
    await page.evaluate('window.__harness.clearStorage ? window.__harness.clearStorage() : localStorage.clear()');

    console.log('\nReels tab, first page');
    await page.goto(`${BASE}/natgeo/reels/`);
    let probe = await page.evaluate(PROBE);
    let cmp = compareTiers(probe, truth.reels);
    check('page is recognised as the reels tab of @natgeo', probe.context.kind === 'reels' && probe.context.username === 'natgeo', probe.context);
    check('first page of tiles is read, each with a view count', probe.tiles.length >= 12 && probe.tiles.every((t) => Number.isFinite(t.views)), probe.tiles.length);
    check(`flagged tiles match ground truth (${cmp.flagged} expected)`, cmp.wrong.length === 0 && cmp.flagged > 0, cmp.wrong);
    check('decoy reel links in nav/header are left alone', probe.strayMarks === 0);
    check('panel is shown with typical and average views', probe.panelShown && /\bTypical\b/.test(probe.panelText) && /\bAverage\b/.test(probe.panelText), probe.panelText.slice(0, 200));
    check('panel lists exactly the flagged reels', probe.listRows === cmp.flagged, { rows: probe.listRows, want: cmp.flagged });
    await page.screenshot('1-first-page');

    console.log('\nScan latest 60');
    await page.evaluate(`${PANEL}.querySelector('button.btn.primary').click()`);
    await sleep(400);
    const during = await page.evaluate(PROBE);
    check('scan shows progress and a Stop button', /\bstop\b/i.test(during.panelText) && /\bscanning\b/i.test(during.panelText) && /\/\s*60/.test(during.panelText), during.panelText.slice(0, 200));
    await page.waitFor(`/scanned \\d+ reels|reached the end|stopped at/i.test([...${PANEL}.children].filter(e => e.tagName !== 'STYLE').map(e => e.innerText).join(' '))`, 45000, 'scan to finish');
    await sleep(500);
    probe = await page.evaluate(PROBE);
    cmp = compareTiers(probe, truth.reels);
    check('scan loaded at least 60 reels', probe.tiles.length >= 60, probe.tiles.length);
    check('scan returned to the original scroll position', probe.scrollY === 0, probe.scrollY);
    check(`flagged tiles match ground truth after the scan (${cmp.flagged} expected)`, cmp.wrong.length === 0 && cmp.flagged > 0, cmp.wrong);
    check('panel lists exactly the flagged reels', probe.listRows === cmp.flagged, { rows: probe.listRows, want: cmp.flagged });
    const laterOutlier = truth.reels.find((r) => r.index >= 12 && cmp.expected.get(r.code));
    if (laterOutlier) {
      const likes = await page.evaluate(`window.ReelOutliers.formatCount(${laterOutlier.likes})`);
      check('likes for a lazily loaded reel came through the intercepted response', probe.panelText.includes(`${likes} likes`), { want: `${likes} likes` });
    }
    await page.screenshot('2-after-scan');

    console.log('\nSettings and toggling');
    const strict = { viralMultiple: 20, notableMultiple: 0, minSample: 5 };
    await page.evaluate(`chrome.storage.local.set({ settings: { viralMultiple: 20, notableMultiple: 0, scanTarget: 60, dimOthers: true, minSample: 5, panelCollapsed: false } })`);
    await sleep(700);
    probe = await page.evaluate(PROBE);
    cmp = compareTiers(probe, truth.reels, strict);
    check('raising the bar to 20x and turning notable off re-flags the grid', cmp.wrong.length === 0, cmp.wrong);
    check('"dim other reels" is applied', probe.dim === true);
    check('dimming leaves reel links outside the grid alone', probe.decoyOpacity.length > 0 && probe.decoyOpacity.every((o) => o === '1'), probe.decoyOpacity);
    await page.screenshot('3-strict-dim');
    await page.evaluate('window.__harness.togglePanel()');
    await sleep(300);
    check('toolbar click hides the panel', (await page.evaluate(PROBE)).panelShown === false);
    await page.evaluate('window.__harness.togglePanel()');
    await sleep(300);
    check('second toolbar click shows it again', (await page.evaluate(PROBE)).panelShown === true);
    await page.goto(`${BASE}/natgeo/reels/`);
    probe = await page.evaluate(PROBE);
    check('settings survive a reload', compareTiers(probe, truth.reels, strict).wrong.length === 0 && probe.dim === true);
    await page.evaluate('window.__harness.clearStorage ? window.__harness.clearStorage() : localStorage.clear()');

    console.log('\nEdge cases');
    await page.goto(`${BASE}/natgeo/reels/?viral=0`);
    probe = await page.evaluate(PROBE);
    check('a profile with no outliers flags nothing', probe.tiles.length >= 12 && probe.tiles.every((t) => !t.tier) && probe.listRows === 0, probe.tiles.filter((t) => t.tier));
    await page.screenshot('4-no-outliers');

    await page.goto(`${BASE}/natgeo/reels/?total=4`);
    probe = await page.evaluate(PROBE);
    check('fewer than 5 reels flags nothing and says why', probe.tiles.length === 4 && probe.tiles.every((t) => !t.tier) && /at least 5/i.test(probe.panelText), probe.panelText.slice(0, 240));

    const truthDe = await (await fetch(`${BASE}/api/debug/natgeo?locale=de`)).json();
    await page.goto(`${BASE}/natgeo/reels/?locale=de`);
    probe = await page.evaluate(PROBE);
    cmp = compareTiers(probe, truthDe.reels);
    check('German-formatted tiles are read and flagged correctly', probe.tiles.every((t) => Number.isFinite(t.views)) && cmp.wrong.length === 0 && cmp.flagged > 0, cmp.wrong);

    await page.goto(`${BASE}/natgeo/`);
    probe = await page.evaluate(PROBE);
    check('profile home shows the "open the Reels tab" card', probe.context.kind === 'profile' && probe.panelShown && /Reels tab/i.test(probe.panelText), probe.panelText.slice(0, 200));
    await page.screenshot('5-profile-card');
  } finally {
    if (browser) browser.close();
    server.kill();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exitCode = failed.length ? 1 : 0;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
