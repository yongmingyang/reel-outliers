#!/usr/bin/env node
// Visual capture: opens the harness in headless Chrome, runs a scan, then
// replays the reveal and saves a burst of PNG frames plus stills of every
// panel state. For eyeballing the design, not a test. Zero dependencies.
//
//   FRAMES_DIR=/some/dir npm run frames
//   FRAMES_DIR=/some/dir FRAMES_DPR=2 npm run frames      (retina)
//   FRAMES_PORT=8811 (harness port), CHROME_PATH=... as in run.js
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = process.env.FRAMES_DIR;
const PORT = Number(process.env.FRAMES_PORT || 8811);
const DPR = Number(process.env.FRAMES_DPR || 1);
const WIDTH = Number(process.env.FRAMES_WIDTH || 1440);
const HEIGHT = Number(process.env.FRAMES_HEIGHT || 900);
const BURST_MS = Number(process.env.FRAMES_BURST_MS || 2200);
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME =
  process.env.CHROME_PATH ||
  ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function launchChrome() {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reel-outliers-frames-'));
  const child = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${profileDir}`, '--remote-debugging-port=0', `--window-size=${WIDTH},${HEIGHT}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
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
  await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: DPR, mobile: false }, sessionId);

  const page = {
    send: (method, params) => send(method, params, sessionId),
    async evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    },
    async goto(url, ready) {
      await send('Page.navigate', { url }, sessionId);
      await page.waitFor(ready || 'document.readyState === "complete" && !!window.ReelOutliers && window.ReelOutliers.__started === true', 10000, `load ${url}`);
      await sleep(400);
    },
    async waitFor(expression, timeoutMs, label) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        try {
          if (await page.evaluate(`!!(${expression})`)) return true;
        } catch (error) {
          // page mid-navigation
        }
        await sleep(100);
      }
      throw new Error(`timed out waiting for: ${label || expression}`);
    },
    async shot(name, clip) {
      const params = { format: 'png', optimizeForSpeed: true };
      if (clip) params.clip = { ...clip, scale: 1 };
      const { data } = await send('Page.captureScreenshot', params, sessionId);
      fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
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

const PANEL = `document.querySelector('reel-outliers-panel').shadowRoot`;
const PANEL_RECT = `(() => { const r = ${PANEL}.querySelector('.root').getBoundingClientRect(); return { x: Math.max(0, r.x - 12) + window.scrollX, y: Math.max(0, r.y - 12) + window.scrollY, width: r.width + 24, height: r.height + 24 }; })()`;

async function panelShot(page, name) {
  const clip = await page.evaluate(PANEL_RECT);
  if (clip.width > 24 && clip.height > 24) await page.shot(name, clip);
}

// A tight crop around the first element matching a page selector (a tile).
async function tileShot(page, name, selector, pad = 10) {
  const y0 = await page.evaluate('window.scrollY');
  await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) el.scrollIntoView({ block: 'center' }); })()`);
  await sleep(120);
  const clip = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.max(0, r.x - ${pad}) + window.scrollX, y: Math.max(0, r.y - ${pad}) + window.scrollY, width: r.width + ${pad * 2}, height: r.height + ${pad * 2} }; })()`);
  if (clip && clip.width > 0 && clip.height > 0) await page.shot(name, clip);
  await page.evaluate(`window.scrollTo(0, ${y0})`);
  await sleep(80);
}

// Grab frames as fast as the browser hands them over, named by elapsed ms.
async function burst(page, prefix, trigger) {
  const t0 = Date.now();
  await page.evaluate(trigger);
  let i = 0;
  while (Date.now() - t0 < BURST_MS) {
    const ms = Date.now() - t0;
    await page.shot(`${prefix}-${String(i).padStart(2, '0')}-${String(ms).padStart(4, '0')}ms`);
    i += 1;
    await sleep(Math.max(0, 85 - ((Date.now() - t0) - ms)));
  }
  return i;
}

async function run() {
  if (!OUT) throw new Error('Set FRAMES_DIR to the directory the frames should go to.');
  if (!CHROME) throw new Error('Chrome not found. Set CHROME_PATH.');
  fs.mkdirSync(OUT, { recursive: true });
  const server = spawn(process.execPath, [path.join(ROOT, 'tests', 'harness', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  let browser;
  try {
    for (let i = 0; i < 40; i++) {
      try {
        if ((await fetch(`${BASE}/api/debug/natgeo`)).ok) break;
      } catch (error) {}
      await sleep(100);
    }
    browser = await launchChrome();
    const { page } = browser;
    const reels = `${BASE}/natgeo/reels/`;
    await page.goto(reels);
    await page.evaluate('window.__harness.clearStorage()');

    // First load: the reveal plays once on its own. Catch it, then the rest state.
    await page.send('Page.navigate', { url: reels });
    await page.waitFor('!!window.ReelOutliers && window.ReelOutliers.__started === true && window.ReelOutliers.highlight.isRevealing()', 10000, 'first reveal');
    const firstCount = await burst(page, 'load', 'null');
    await sleep(300);
    await page.shot('state-01-first-page');
    await panelShot(page, 'panel-01-first-page');

    // Scan, then the reveal that follows it.
    await page.evaluate(`${PANEL}.querySelector('button.btn.primary').click()`);
    await sleep(2200);
    await page.shot('state-02-scanning');
    await panelShot(page, 'panel-02-scanning');
    await page.waitFor('window.ReelOutliers.highlight.isRevealing()', 60000, 'scan to finish and reveal');
    const scanCount = await burst(page, 'scan', 'null');
    await sleep(300);
    await page.shot('state-03-after-scan');
    await panelShot(page, 'panel-03-after-scan');

    // Replay from the panel: the burst the owner will film, with the grid
    // scrolled up under the tabs the way it would be on camera.
    await page.evaluate(`window.scrollTo(0, document.querySelector('[role="tablist"]').getBoundingClientRect().top + window.scrollY - 8)`);
    await sleep(500);
    await page.shot('state-03b-grid-in-view');
    const replayCount = await burst(page, 'replay', `${PANEL}.querySelector('button.replay').click()`);
    await sleep(300);

    await tileShot(page, 'tile-01-viral', 'a[data-ro-tier="viral"]');
    await tileShot(page, 'tile-02-notable', 'a[data-ro-tier="notable"]');

    // Hover a row: its tile gets the target brackets.
    await page.evaluate(`${PANEL}.querySelector('li.row').dispatchEvent(new MouseEvent('mouseenter'))`);
    await sleep(150);
    await page.shot('state-04-row-hover');
    await tileShot(page, 'tile-03-viral-focus', 'a[data-ro-focus]');
    await page.evaluate(`${PANEL}.querySelector('li.row').dispatchEvent(new MouseEvent('mouseleave'))`);

    // Settings open, x-ray on, dim on.
    await page.evaluate(`(() => { const r = ${PANEL}; r.querySelector('details').open = true; const boxes = r.querySelectorAll('.check input'); boxes.forEach((b) => { b.checked = true; b.dispatchEvent(new Event('change')); }); })()`);
    await sleep(600);
    await page.shot('state-05-xray-dim');
    await tileShot(page, 'tile-04-plain-xray', 'a[data-ro-tile]:not([data-ro-tier])');
    await panelShot(page, 'panel-05-settings');
    await page.evaluate(`(() => { const r = ${PANEL}; const boxes = r.querySelectorAll('.check input'); boxes.forEach((b) => { b.checked = false; b.dispatchEvent(new Event('change')); }); r.querySelector('details').open = false; })()`);
    await sleep(400);

    // Collapsed tab.
    await page.evaluate(`${PANEL}.querySelector('.icon-btn').click()`);
    await sleep(300);
    await page.shot('state-06-collapsed');
    await panelShot(page, 'panel-06-collapsed');
    await page.evaluate(`${PANEL}.querySelector('.pill').click()`);
    await sleep(300);

    // Edge states.
    await page.goto(`${BASE}/natgeo/reels/?viral=0`);
    await sleep(2200);
    await panelShot(page, 'panel-07-no-outliers');
    // The quiet finish when there is nothing to celebrate.
    const nocritCount = await burst(page, 'nocrit', `${PANEL}.querySelector('button.replay').click()`);
    await page.goto(`${BASE}/natgeo/reels/?total=4`);
    await panelShot(page, 'panel-08-insufficient');
    await page.goto(`${BASE}/natgeo/`);
    await panelShot(page, 'panel-09-profile-card');

    // Loading state (no analysis yet) from the static preview page.
    const preview = 'file://' + path.join(ROOT, 'tests', 'preview', 'index.html');
    await page.goto(preview, 'document.readyState === "complete" && !!window.__preview');
    await page.evaluate('window.__preview.setState("loading")');
    await sleep(700);
    await panelShot(page, 'panel-10-loading');
    // Marks over bright, white and pure-yellow thumbnails (the preview's worst cases).
    await page.evaluate('window.__preview.setState("outliers")');
    await sleep(700);
    await page.shot('state-07-preview-bright-tiles');
    await tileShot(page, 'tile-05-preview-viral-bright', 'a[data-ro-tier="viral"]');
    await tileShot(page, 'tile-06-preview-notable', 'a[data-ro-tier="notable"]');
    await page.evaluate('document.getElementById("t-xray").click()');
    await sleep(200);
    await page.shot('state-08-preview-xray');
    await tileShot(page, 'tile-07-preview-plain-bright', 'a[data-ro-tile]:not([data-ro-tier])');

    console.log(`frames: load ${firstCount}, scan ${scanCount}, replay ${replayCount}, nocrit ${nocritCount}; stills written to ${OUT}`);
  } finally {
    if (browser) browser.close();
    server.kill();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
