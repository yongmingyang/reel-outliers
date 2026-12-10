// Floating analysis panel, rendered in an open shadow root so Instagram's CSS
// cannot reach it and ours cannot leak out.
// The DOM is built once; render() only patches text and attributes and
// reconciles the outlier list by code, so it is safe to call many times a
// second. Page data is only ever written with textContent / setAttribute.
(() => {
  const RO = (globalThis.ReelOutliers = globalThis.ReelOutliers || {});

  const CODE_RE = /^[A-Za-z0-9_-]+$/;
  const USER_RE = /^[A-Za-z0-9._]{1,30}$/;
  const DEBOUNCE_MS = 350;
  const ROLL_MS = 520;
  const CURSOR = '▍'; // ▍

  // Strip: log x axis from 0.1x to at least 40x.
  const STRIP_LO = 0.1;
  const STRIP_HI_MIN = 40;

  // Matches highlight.js so the panel moves in time with the grid sweep.
  const DEFAULT_TIMING = { sweepStart: 120, sweepMs: 860 };

  const LIMITS = {
    scanTarget: { min: 12, max: 600, step: 12, integer: true },
    viralMultiple: { min: 2, max: 50, step: 0.5 },
    notableMultiple: { min: 0, max: 20, step: 0.5 },
  };

  // ---------- helpers ----------

  function fmtCount(n) {
    if (typeof RO.formatCount === 'function') return RO.formatCount(n);
    return typeof n === 'number' && isFinite(n) ? String(Math.round(n)) : '–';
  }

  function fmtMultiple(x) {
    if (typeof RO.formatMultiple === 'function') return RO.formatMultiple(x);
    return typeof x === 'number' && isFinite(x) ? String(Math.round(x * 10) / 10) + 'x' : '–';
  }

  // Setting values like 10 or 2.5 -> "10x", "2.5x".
  function fmtSetting(x) {
    return String(Math.round(Number(x) * 10) / 10) + 'x';
  }

  function fmtInt(n) {
    return typeof n === 'number' && isFinite(n) ? String(Math.round(n)) : '0';
  }

  function reelUrl(code) {
    if (typeof RO.reelUrl === 'function') return RO.reelUrl(code);
    return CODE_RE.test(code) ? 'https://www.instagram.com/reel/' + code + '/' : null;
  }

  function clampSetting(key, raw) {
    const lim = LIMITS[key];
    if (raw === '' || raw == null) return null;
    let n = Number(raw);
    if (!isFinite(n)) return null;
    n = Math.min(lim.max, Math.max(lim.min, n));
    if (lim.integer) n = Math.round(n);
    else n = Math.round(n * 2) / 2; // keep to the 0.5 grid
    return n;
  }

  function setText(el, text) {
    const t = String(text);
    if (el.textContent !== t) el.textContent = t;
  }

  function setAttr(el, name, value) {
    if (value === null || value === undefined || value === false) {
      if (el.hasAttribute(name)) el.removeAttribute(name);
    } else {
      const v = value === true ? '' : String(value);
      if (el.getAttribute(name) !== v) el.setAttribute(name, v);
    }
  }

  function show(el, on) {
    setAttr(el, 'hidden', !on);
  }

  function todayStamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function reducedMotion() {
    return !!(globalThis.matchMedia && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  // cubic-bezier(x1, y1, x2, y2) as a function of progress 0..1.
  function bezier(x1, y1, x2, y2) {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    const sx = (t) => ((ax * t + bx) * t + cx) * t;
    const sy = (t) => ((ay * t + by) * t + cy) * t;
    const dx = (t) => (3 * ax * t + 2 * bx) * t + cx;
    return (x) => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 6; i++) {
        const d = dx(t);
        if (Math.abs(d) < 1e-6) break;
        t -= (sx(t) - x) / d;
      }
      return sy(Math.min(1, Math.max(0, t)));
    };
  }
  // Most of the travel early, long settle: a figure that lands, not one that floats.
  const EASE_ROLL = bezier(0.22, 1, 0.36, 1);

  // A number that rolls to its new value when (and only when) it changes.
  function makeRoller(node, fmt) {
    let shown = null;
    let target = null;
    let from = 0;
    let t0 = 0;
    let raf = 0;
    function frame(now) {
      const p = Math.min(1, (now - t0) / ROLL_MS);
      shown = from + (target - from) * EASE_ROLL(p);
      setText(node, fmt(shown));
      if (p < 1) raf = requestAnimationFrame(frame);
      else {
        raf = 0;
        shown = target;
        setText(node, fmt(target));
      }
    }
    return {
      set(value) {
        const v = typeof value === 'number' && isFinite(value) ? value : null;
        if (v === target && (raf || shown === v)) return;
        if (v === null || shown === null || reducedMotion() || !node.isConnected) {
          if (raf) cancelAnimationFrame(raf);
          raf = 0;
          target = v;
          shown = v;
          setText(node, fmt(v));
          return;
        }
        from = shown;
        target = v;
        t0 = performance.now();
        if (!raf) raf = requestAnimationFrame(frame);
      },
      stop() {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      },
    };
  }

  // ---------- stylesheet ----------

  const CSS = `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; border-radius: 0; }
[hidden] { display: none !important; }

.root {
  /* Brand palette. Lime is a signal (viral tier, live state), not an accent.
     The grid marks in content.css use the same values. */
  --ground: #16150F;
  --line: #3A382F;
  --ink: #F2EDE4;
  --muted: #736E62;
  --accent: #B4523A;
  --signal: #9EFF00;
  --mono: "JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  --display: "Bricolage Grotesque", "Helvetica Neue", Arial, sans-serif;
  --sans: -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;

  font: 400 12px/1.4 var(--mono);
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum" 1;
  -webkit-font-smoothing: antialiased;
  text-align: left;
}

button, input, a { font: inherit; color: inherit; letter-spacing: inherit; }
button { cursor: pointer; }
:focus { outline: none; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.lbl { color: var(--muted); letter-spacing: 0.06em; }
.cur { color: var(--signal); font-weight: 400; letter-spacing: 0; }
.blink { animation: ro-blink 1s steps(1, end) infinite; }
@keyframes ro-blink { 50% { opacity: 0; } }

/* ----- profile card ----- */
.card {
  width: 300px;
  background: var(--ground);
  border: 1px solid var(--line);
  border-top: 3px solid var(--signal);
  padding: 14px 16px 12px;
}
.card .brand { margin-bottom: 10px; }
.card p { margin: 0 0 6px; font: 400 13px/1.45 var(--sans); color: var(--ink); overflow-wrap: anywhere; }
.card a {
  display: inline-flex; align-items: center; min-height: 28px;
  color: var(--accent); text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1px;
}
.card a:hover { color: var(--ink); }

/* ----- collapsed tab ----- */
.pill {
  display: inline-flex; align-items: center; gap: 8px;
  min-height: 34px; padding: 0 14px 0 12px;
  background: var(--ground); border: 1px solid var(--line);
  font: 400 12px/1 var(--mono); letter-spacing: 0.06em; color: var(--ink);
}
.pill:hover { border-color: var(--accent); }
.pill[data-zero] .cur { color: var(--muted); }

/* ----- full panel ----- */
.panel { width: 340px; display: flex; flex-direction: column; max-height: min(88vh, 780px); }
.rule { flex: none; height: 3px; background: var(--signal); }
.body {
  flex: 1 1 auto; min-height: 0;
  display: flex; flex-direction: column;
  background: var(--ground);
  border: 1px solid var(--line); border-top: 0;
  overflow: hidden auto;
  overscroll-behavior: contain;
  scrollbar-width: thin; scrollbar-color: var(--line) transparent;
}
.sec { flex: none; border-bottom: 1px solid var(--line); }

.head { display: flex; align-items: center; gap: 8px; padding: 4px 4px 4px 16px; }
.brand { display: flex; align-items: baseline; gap: 0; white-space: nowrap; min-width: 0; flex: 1; letter-spacing: 0.02em; }
.brand .cur { margin: 0 8px 0 1px; }
.user { color: var(--muted); min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.icon-btn {
  flex: none; width: 32px; height: 32px;
  display: inline-flex; align-items: center; justify-content: center;
  background: transparent; border: 0; color: var(--muted); font-size: 14px;
}
.icon-btn:hover { color: var(--accent); }

/* stats: the median is the one big figure */
.stats { padding: 14px 16px 14px; }
.hero {
  display: block; margin: 8px 0 14px;
  font: 800 56px/0.86 var(--display);
  letter-spacing: -0.03em;
  color: var(--ink);
  white-space: nowrap;
}
.ledger { display: flex; gap: 22px; margin: 0; }
.ledger > div { display: flex; gap: 7px; align-items: baseline; }
.ledger dt { margin: 0; }
.ledger dd { margin: 0; color: var(--ink); }

/* distribution strip */
.strip { padding: 14px 16px 8px; }
.plot { position: relative; height: 40px; border-bottom: 1px solid var(--line); }
.plot .mark { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--line); }
.plot .t {
  position: absolute; bottom: 0; width: 1px; height: 12px;
  background: var(--muted); opacity: 0.55;
  transform-origin: 50% 100%;
}
.plot .t.notable { background: var(--accent); opacity: 1; height: 22px; }
.plot .t.viral { background: var(--signal); opacity: 1; width: 2px; height: 36px; }
.plot .t.hot { background: var(--ink); opacity: 1; }
.plot .hit {
  position: absolute; top: 0; bottom: -1px; width: 16px; margin-left: -7px;
  padding: 0; border: 0; background: transparent; z-index: 2;
}
.plot .hit:focus-visible { outline-offset: 0; }
.axis { position: relative; height: 16px; margin-top: 4px; font-size: 10px; color: var(--muted); }
.axis span { position: absolute; top: 0; transform: translateX(-50%); white-space: nowrap; }
.axis span.end { transform: none; right: 0; }
.strip.drawing .t { animation: ro-tick 180ms cubic-bezier(0.05, 0.7, 0.1, 1) both; animation-delay: var(--d, 0ms); }
@keyframes ro-tick { from { transform: scaleY(0); } to { transform: scaleY(1); } }

/* scan */
.scan { padding: 12px 16px; display: grid; gap: 8px; }
.scan-row { display: flex; gap: 10px; align-items: center; }
.target { display: inline-flex; align-items: center; gap: 8px; color: var(--muted); letter-spacing: 0.06em; }
input[type="number"] {
  width: 56px; height: 34px; padding: 0 8px;
  background: var(--ground); color: var(--ink);
  border: 1px solid var(--line);
  font: 400 12px/1 var(--mono);
  -moz-appearance: textfield; appearance: textfield;
}
input[type="number"]::-webkit-inner-spin-button,
input[type="number"]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
input[type="number"]:hover { border-color: var(--muted); }
input[type="number"]:focus-visible { outline-offset: -1px; border-color: var(--accent); }

.btn {
  min-height: 34px; padding: 0 14px;
  border: 1px solid var(--line); background: transparent; color: var(--ink);
  font: 400 12px/1 var(--mono); letter-spacing: 0.04em; white-space: nowrap;
  display: inline-flex; align-items: center; justify-content: center;
}
.btn:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
.btn:disabled { color: var(--muted); cursor: default; }
.btn.primary {
  flex: 1; justify-content: flex-start;
  background: var(--accent); border-color: var(--accent); color: var(--ink); font-weight: 700;
}
.btn.primary:hover:not(:disabled) { background: transparent; color: var(--accent); }

.run { display: grid; grid-template-columns: 1fr auto; column-gap: 14px; row-gap: 9px; align-items: center; }
.run-head { display: flex; justify-content: space-between; align-items: baseline; letter-spacing: 0.06em; }
.run-head .lbl { color: var(--ink); }
.track { grid-column: 1; position: relative; height: 3px; background: var(--line); }
.track > i { position: absolute; left: 0; top: 0; bottom: 0; width: 0; background: var(--ink); transition: width 300ms cubic-bezier(0.2, 0, 0, 1); }
.track > i::after { content: ""; position: absolute; right: -3px; top: -2px; width: 3px; height: 7px; background: var(--signal); }
.run .btn { grid-column: 2; grid-row: 1 / span 2; }

.status { margin: 0; color: var(--muted); letter-spacing: 0.04em; }
.status:empty { display: none; }
/* A scan that reached its target is already said by "scanned N" above and by
   the reveal; keep it for screen readers only. */
.status.quiet { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* outlier list: a metrics log */
.list {
  flex: 1 1 auto; min-height: 96px; overflow-y: auto; overscroll-behavior: contain;
  scrollbar-width: thin; scrollbar-color: var(--line) transparent;
  border-bottom: 1px solid var(--line);
}
.group-head {
  display: flex; align-items: baseline; gap: 8px;
  padding: 12px 16px 8px; letter-spacing: 0.06em;
}
.group-head .n { font-weight: 700; }
.group-head.viral .n { color: var(--signal); }
.group-head.notable .n { color: var(--accent); }
.group-head .rule-text { margin-left: auto; color: var(--muted); }
ol { list-style: none; margin: 0; padding: 0; }

.row { display: flex; align-items: stretch; border-top: 1px solid var(--line); }
.locate {
  flex: 1; min-width: 0; min-height: 46px;
  display: grid; grid-template-columns: 64px 1fr; column-gap: 8px; row-gap: 3px; align-content: center;
  padding: 7px 0 7px 14px; border: 0; border-left: 2px solid transparent;
  background: transparent; text-align: left;
}
.locate:focus-visible, .open:focus-visible { outline-offset: -2px; }
.mult { grid-row: 1 / span 2; align-self: center; font-weight: 700; font-size: 15px; line-height: 1; letter-spacing: 0; }
.row[data-tier="viral"] .mult { color: var(--signal); }
.row[data-tier="notable"] .mult { color: var(--accent); }
.views { color: var(--ink); font-size: 12.5px; line-height: 1.2; white-space: nowrap; }
.views .u { color: var(--muted); }
.pin { color: var(--muted); margin-left: 10px; letter-spacing: 0.06em; }
.meta { color: var(--muted); font-size: 11px; line-height: 1.2; white-space: pre; overflow: hidden; text-overflow: ellipsis; }
.open {
  flex: none; display: inline-flex; align-items: center;
  padding: 0 16px 0 10px; color: var(--muted); text-decoration: none; letter-spacing: 0.06em;
}
.open:hover { color: var(--accent); text-decoration: underline; text-underline-offset: 3px; }
.row:hover, .row.hot { background: rgba(180, 82, 58, 0.12); }
.row:hover .locate, .row.hot .locate { border-left-color: var(--accent); }
.list.stamping .row { animation: ro-stamp 260ms linear both; animation-delay: var(--d, 0ms); }
@keyframes ro-stamp {
  0% { clip-path: inset(0 100% 0 0); background: rgba(242, 237, 228, 0.16); }
  35% { clip-path: inset(0 0 0 0); background: rgba(242, 237, 228, 0.16); }
  36%, 100% { clip-path: inset(0 0 0 0); background: transparent; }
}

.empty { margin: 14px 16px; color: var(--ink); font: 400 13px/1.45 var(--sans); max-width: 36ch; }

/* settings */
details { flex: none; border-bottom: 1px solid var(--line); }
summary {
  list-style: none; cursor: pointer; display: flex; align-items: center; gap: 8px;
  min-height: 36px; padding: 0 16px; color: var(--muted); letter-spacing: 0.06em;
}
summary::-webkit-details-marker { display: none; }
summary:hover { color: var(--ink); }
summary .chev { display: inline-block; transition: transform 120ms cubic-bezier(0.2, 0, 0, 1); }
details[open] summary .chev { transform: rotate(90deg); }
.fields { padding: 2px 16px 14px; display: grid; gap: 6px; }
.field { display: flex; align-items: center; justify-content: space-between; gap: 10px; letter-spacing: 0.04em; }
.field .ctl { display: inline-flex; align-items: center; gap: 8px; }
.field input[type="number"] { height: 30px; }
.field .unit { color: var(--muted); min-width: 64px; }
.check { display: flex; align-items: center; gap: 10px; min-height: 30px; cursor: pointer; font: 400 12.5px/1.3 var(--sans); }
.check input {
  -webkit-appearance: none; appearance: none; flex: none;
  width: 16px; height: 16px; margin: 0; padding: 3px;
  border: 1px solid var(--muted); background: transparent content-box; cursor: pointer;
}
.check input:checked { border-color: var(--accent); background: var(--accent) content-box; }
.check input:focus-visible { outline-offset: 2px; }

/* footer */
.foot { display: flex; flex: none; padding: 0 6px; }
.link {
  min-height: 38px; padding: 0 10px; border: 0; background: transparent;
  color: var(--ink); letter-spacing: 0.04em; white-space: nowrap;
}
.link:hover:not(:disabled) { color: var(--accent); }
.link:disabled { color: var(--muted); cursor: default; }
.link.replay { margin-left: auto; }

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { transition: none !important; animation: none !important; }
}
`;

  // ---------- factory ----------

  function createPanel(callbacks) {
    const cb = callbacks || {};
    const call = (name, arg) => {
      try {
        if (typeof cb[name] === 'function') cb[name](arg);
      } catch (err) {
        if (globalThis.console) console.error('[reel-outliers] panel callback', name, err);
      }
    };

    const host = document.createElement('reel-outliers-panel');
    host.style.cssText = [
      'all: initial',
      'position: fixed !important',
      'right: 16px !important',
      'bottom: 16px !important',
      'z-index: 2147483000 !important',
      'display: none',
      'pointer-events: auto',
    ].join(';');
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = CSS;
    shadow.appendChild(style);

    const root = el('div', 'root');
    shadow.appendChild(root);

    function brand(withUser) {
      const b = el('div', 'brand');
      b.append(el('span', null, 'reel-outliers'), el('span', 'cur', CURSOR));
      if (withUser) b.append(withUser);
      return b;
    }

    // --- profile card ---
    const card = el('div', 'card');
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', 'Reel Outliers');
    const cardText = el('p');
    const cardLink = el('a', null, 'Go to Reels');
    card.append(brand(null), cardText, cardLink);

    // --- collapsed tab ---
    const pill = el('button', 'pill');
    pill.type = 'button';
    pill.setAttribute('aria-label', 'Expand Reel Outliers panel');
    const pillCur = el('span', 'cur', CURSOR);
    const pillText = el('span');
    pill.append(pillCur, pillText);

    // --- full panel ---
    const panel = el('section', 'panel');
    panel.setAttribute('aria-label', 'Reel Outliers');
    const body = el('div', 'body');
    panel.append(el('div', 'rule'), body);

    const head = el('div', 'head sec');
    const userEl = el('span', 'user');
    const headBrand = brand(userEl);
    const headCur = headBrand.querySelector('.cur');
    const collapseBtn = el('button', 'icon-btn', '–');
    collapseBtn.type = 'button';
    collapseBtn.setAttribute('aria-label', 'Collapse panel');
    collapseBtn.setAttribute('title', 'Collapse');
    head.append(headBrand, collapseBtn);

    // stats
    const stats = el('div', 'stats sec');
    const heroLabel = el('span', 'lbl', 'typical reel');
    const typicalVal = el('span', 'hero');
    typicalVal.setAttribute('title', 'Median views of the scanned reels');
    const ledger = el('dl', 'ledger');
    const avgVal = el('dd');
    const maxVal = el('dd');
    const countVal = el('dd');
    const ledgerItem = (label, dd, title) => {
      const d = el('div');
      const dt = el('dt', 'lbl', label);
      dt.setAttribute('title', title);
      d.append(dt, dd);
      return d;
    };
    ledger.append(
      ledgerItem('avg', avgVal, 'Average (mean) views'),
      ledgerItem('top', maxVal, 'Most viewed reel'),
      ledgerItem('scanned', countVal, 'Reels with a view count'),
    );
    stats.append(heroLabel, typicalVal, ledger);
    const rollTypical = makeRoller(typicalVal, fmtCount);
    const rollAvg = makeRoller(avgVal, fmtCount);
    const rollMax = makeRoller(maxVal, fmtCount);
    const rollCount = makeRoller(countVal, fmtInt);

    // distribution strip
    const strip = el('div', 'strip sec');
    const plot = el('div', 'plot');
    plot.setAttribute('role', 'img');
    const axis = el('div', 'axis');
    axis.setAttribute('aria-hidden', 'true');
    strip.append(plot, axis);

    // scan
    const scan = el('div', 'scan sec');
    const scanIdle = el('div', 'scan-row');
    const scanBtn = el('button', 'btn primary');
    scanBtn.type = 'button';
    const targetLabel = el('label', 'target');
    const targetInput = numberInput('scanTarget', 'Number of reels to scan');
    targetLabel.append(targetInput, document.createTextNode('reels'));
    scanIdle.append(scanBtn, targetLabel);

    const scanRun = el('div', 'run');
    const runHead = el('div', 'run-head');
    const runLabel = el('span', 'lbl');
    runLabel.append(document.createTextNode('scanning '), el('span', 'cur blink', CURSOR));
    const progNum = el('span');
    runHead.append(runLabel, progNum);
    const bar = el('div', 'track');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', 'Scan progress');
    bar.setAttribute('aria-valuemin', '0');
    const barFill = el('i');
    bar.appendChild(barFill);
    const stopBtn = el('button', 'btn', 'stop');
    stopBtn.type = 'button';
    scanRun.append(runHead, stopBtn, bar);

    const status = el('p', 'status');
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('role', 'status');
    scan.append(scanIdle, scanRun, status);

    // list
    const list = el('div', 'list');
    list.setAttribute('tabindex', '-1');
    const groupHead = (tier) => {
      const h = el('div', 'group-head ' + tier);
      const n = el('span', 'n');
      const r = el('span', 'rule-text');
      h.append(el('span', 'lbl', tier), n, r);
      return { h, n, r };
    };
    const viralHead = groupHead('viral');
    const viralList = el('ol');
    viralList.setAttribute('aria-label', 'Viral reels');
    const notableHead = groupHead('notable');
    const notableList = el('ol');
    notableList.setAttribute('aria-label', 'Notable reels');
    const empty = el('p', 'empty');
    list.append(empty, viralHead.h, viralList, notableHead.h, notableList);

    // settings
    const details = el('details');
    const summary = el('summary');
    summary.append(el('span', 'chev', '>'), document.createTextNode('thresholds and display'));
    const fields = el('div', 'fields');
    const viralInput = numberInput('viralMultiple', null);
    const notableInput = numberInput('notableMultiple', null);
    const notableUnit = el('span', 'unit');
    fields.append(
      field('viral at', viralInput, el('span', 'unit', 'x typical')),
      field('notable at', notableInput, notableUnit),
    );
    const dimInput = checkbox(fields, 'Dim other reels on the grid');
    const allInput = checkbox(fields, 'Show every reel’s multiple');
    details.append(summary, fields);

    // footer
    const foot = el('div', 'foot');
    const copyBtn = el('button', 'link', 'copy list');
    copyBtn.type = 'button';
    const csvBtn = el('button', 'link', 'export csv');
    csvBtn.type = 'button';
    const replayBtn = el('button', 'link replay', 'replay');
    replayBtn.type = 'button';
    replayBtn.setAttribute('title', 'Replay the scan reveal on the grid');
    foot.append(copyBtn, csvBtn, replayBtn);

    body.append(head, stats, strip, scan, list, details, foot);
    root.append(card, pill, panel);
    document.documentElement.appendChild(host);

    // ---------- state ----------
    let vm = null;
    let userVisible = true;
    let destroyed = false;
    const rowEls = new Map(); // code -> row parts
    const tickEls = new Map(); // code -> tick element (outliers only)
    const timers = {};
    let copyResetTimer = null;
    let revealTimer = null;
    let copyBusy = false;
    let stripKey = '';
    let hotCode = null;

    // ---------- builders ----------

    function numberInput(key, ariaLabel) {
      const lim = LIMITS[key];
      const input = document.createElement('input');
      input.type = 'number';
      input.min = String(lim.min);
      input.max = String(lim.max);
      input.step = String(lim.step);
      input.inputMode = lim.integer ? 'numeric' : 'decimal';
      if (ariaLabel) input.setAttribute('aria-label', ariaLabel);
      input.addEventListener('input', () => {
        if (key === 'scanTarget') syncScanLabel();
        if (key === 'notableMultiple') syncNotableUnit();
        clearTimeout(timers[key]);
        timers[key] = setTimeout(() => commitNumber(key, input, false), DEBOUNCE_MS);
      });
      input.addEventListener('change', () => commitNumber(key, input, true));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          commitNumber(key, input, true);
          if (key === 'scanTarget') startScan();
        }
      });
      return input;
    }

    function field(labelText, input, unit) {
      const row = el('label', 'field');
      const ctl = el('span', 'ctl');
      ctl.append(input, unit);
      row.append(el('span', 'lbl', labelText), ctl);
      return row;
    }

    function checkbox(parent, text) {
      const label = el('label', 'check');
      const input = document.createElement('input');
      input.type = 'checkbox';
      label.append(input, document.createTextNode(text));
      parent.append(label);
      return input;
    }

    // Debounced commit while typing; on change/blur also normalise the text.
    function commitNumber(key, input, normalise) {
      clearTimeout(timers[key]);
      timers[key] = null;
      const v = clampSetting(key, input.value);
      if (v === null) {
        if (normalise && vm) input.value = String(vm.settings[key]);
        return;
      }
      if (normalise && input.value !== String(v)) input.value = String(v);
      if (key === 'scanTarget') syncScanLabel();
      if (key === 'notableMultiple') syncNotableUnit();
      if (!vm || vm.settings[key] !== v) {
        if (vm) vm = Object.assign({}, vm, { settings: Object.assign({}, vm.settings, { [key]: v }) });
        call('onSettingsChange', { [key]: v });
      }
    }

    function currentTarget() {
      const v = clampSetting('scanTarget', targetInput.value);
      if (v !== null) return v;
      return vm ? vm.settings.scanTarget : 60;
    }

    function syncScanLabel() {
      setText(scanBtn, 'scan latest ' + currentTarget());
    }

    function syncNotableUnit() {
      const v = clampSetting('notableMultiple', notableInput.value);
      setText(notableUnit, v === 0 ? 'off' : 'x typical');
    }

    function startScan() {
      if (vm && vm.scan && vm.scan.running) return;
      if (timers.scanTarget) commitNumber('scanTarget', targetInput, true);
      call('onScan', currentTarget());
    }

    function setCollapsed(collapsed) {
      if (vm) {
        vm = Object.assign({}, vm, { settings: Object.assign({}, vm.settings, { panelCollapsed: collapsed }) });
        render(vm);
      }
      call('onSettingsChange', { panelCollapsed: collapsed });
      (collapsed ? pill : collapseBtn).focus();
    }

    function toggleSetting(key, input) {
      if (vm) vm = Object.assign({}, vm, { settings: Object.assign({}, vm.settings, { [key]: input.checked }) });
      call('onSettingsChange', { [key]: input.checked });
    }

    // Row, strip tick and grid tile light up together.
    function setHot(code) {
      const next = typeof code === 'string' && rowEls.has(code) ? code : null;
      if (next === hotCode) return;
      if (hotCode) {
        const r = rowEls.get(hotCode);
        if (r) r.li.classList.remove('hot');
        const t = tickEls.get(hotCode);
        if (t) t.classList.remove('hot');
      }
      hotCode = next;
      if (next) {
        rowEls.get(next).li.classList.add('hot');
        const t = tickEls.get(next);
        if (t) t.classList.add('hot');
      }
      call('onFocusReel', next);
    }

    // ---------- events ----------

    collapseBtn.addEventListener('click', () => setCollapsed(true));
    pill.addEventListener('click', () => setCollapsed(false));
    scanBtn.addEventListener('click', startScan);
    stopBtn.addEventListener('click', () => call('onStop'));
    dimInput.addEventListener('change', () => toggleSetting('dimOthers', dimInput));
    allInput.addEventListener('change', () => toggleSetting('showAll', allInput));
    replayBtn.addEventListener('click', () => call('onReplay'));

    copyBtn.addEventListener('click', async () => {
      if (!vm || !vm.analysis || copyBusy) return;
      const username = (vm.context && vm.context.username) || '';
      let ok = false;
      copyBusy = true;
      try {
        const text = typeof RO.toClipboardText === 'function'
          ? RO.toClipboardText(vm.analysis, username)
          : '';
        if (text && navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          ok = true;
        }
      } catch (_) {
        ok = false;
      }
      copyBusy = false;
      if (destroyed) return;
      setText(copyBtn, ok ? 'copied' : 'copy failed');
      clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => setText(copyBtn, 'copy list'), 1600);
    });

    csvBtn.addEventListener('click', () => {
      if (!vm || !vm.analysis || typeof RO.toCsv !== 'function') return;
      const username = (vm.context && vm.context.username) || 'profile';
      const csv = RO.toCsv(vm.analysis.rows || [], username);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'reel-outliers-' + String(username).replace(/[^A-Za-z0-9._-]/g, '_') + '-' + todayStamp() + '.csv';
      a.style.display = 'none';
      root.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    });

    // ---------- rows ----------

    function makeRow(code) {
      const li = el('li', 'row');
      const locate = el('button', 'locate');
      locate.type = 'button';
      locate.setAttribute('title', 'Show on the grid');
      const mult = el('span', 'mult');
      const views = el('span', 'views');
      const viewsNum = el('span');
      const pin = el('span', 'pin', 'pinned');
      views.append(viewsNum, el('span', 'u', ' views'), pin);
      const meta = el('span', 'meta');
      locate.append(mult, views, meta);
      locate.addEventListener('click', () => call('onLocate', code));

      const open = el('a', 'open', 'open');
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      open.setAttribute('aria-label', 'Open reel in a new tab');
      open.setAttribute('title', 'Open reel in a new tab');
      const url = reelUrl(code);
      if (url) open.href = url;
      else open.hidden = true;

      li.append(locate, open);
      li.addEventListener('mouseenter', () => setHot(code));
      li.addEventListener('mouseleave', () => { if (hotCode === code) setHot(null); });
      li.addEventListener('focusin', () => setHot(code));
      li.addEventListener('focusout', (e) => { if (!li.contains(e.relatedTarget) && hotCode === code) setHot(null); });
      return { li, locate, mult, viewsNum, pin, meta };
    }

    function updateRow(parts, row, index) {
      setAttr(parts.li, 'data-tier', row.tier);
      setText(parts.mult, fmtMultiple(row.multiple));
      setText(parts.viewsNum, fmtCount(row.views));
      show(parts.pin, !!row.pinned);
      const bits = [];
      if (typeof row.likes === 'number') bits.push(fmtCount(row.likes) + ' likes');
      if (typeof row.comments === 'number') bits.push(fmtCount(row.comments) + ' comments');
      setText(parts.meta, bits.join('   '));
      show(parts.meta, bits.length > 0);
      const label = 'Show reel ' + (index + 1) + ' on the grid: ' + fmtMultiple(row.multiple) + ' typical, ' + fmtCount(row.views) + ' views' + (row.pinned ? ', pinned' : '');
      setAttr(parts.locate, 'aria-label', label);
    }

    function reconcile(listEl, rows, offset, seen) {
      let i = 0;
      for (const row of rows) {
        if (!row || typeof row.code !== 'string' || !CODE_RE.test(row.code)) continue;
        let parts = rowEls.get(row.code);
        if (!parts) {
          parts = makeRow(row.code);
          rowEls.set(row.code, parts);
        }
        seen.add(row.code);
        updateRow(parts, row, offset + i);
        const at = listEl.children[i];
        if (at !== parts.li) listEl.insertBefore(parts.li, at || null);
        i++;
      }
      // Leftovers are either gone (removed below in render) or belong to the
      // other group, which will re-insert them.
      while (listEl.children.length > i) listEl.lastElementChild.remove();
      return i;
    }

    // ---------- distribution strip ----------

    function stripWidth() {
      return 306; // 340 panel - 2 border - 32 padding
    }

    // Rebuilt only when the multiples or thresholds change, so a render()
    // during loading that brings nothing new costs one string compare.
    function drawStrip(a, s) {
      const rows = a && Array.isArray(a.rows) ? a.rows : [];
      const vMul = Number(s.viralMultiple) || 10;
      const nMul = a && a.notableThreshold != null ? Number(s.notableMultiple) || 0 : 0;
      let maxM = 0;
      const parts = [vMul, nMul, a && a.sufficient ? 1 : 0];
      for (const r of rows) {
        if (!r || typeof r.multiple !== 'number' || !isFinite(r.multiple)) continue;
        if (r.multiple > maxM) maxM = r.multiple;
        parts.push(r.code, Math.round(r.multiple * 1000), r.tier);
      }
      const key = parts.join('|');
      if (key === stripKey) return;
      stripKey = key;

      const W = stripWidth();
      const lo = Math.log10(STRIP_LO);
      const hi = Math.log10(Math.max(STRIP_HI_MIN, maxM * 1.15));
      const xOf = (m) => {
        const v = (Math.log10(Math.max(STRIP_LO, m)) - lo) / (hi - lo);
        return Math.round(Math.min(1, Math.max(0, v)) * (W - 2));
      };
      const timing = DEFAULT_TIMING;

      plot.textContent = '';
      axis.textContent = '';
      tickEls.clear();
      const frag = document.createDocumentFragment();
      const marks = [[1, '1x']];
      if (nMul > 0) marks.push([nMul, fmtSetting(nMul)]);
      marks.push([vMul, fmtSetting(vMul)]);
      // Every threshold gets its line. Labels are placed viral first, then 1x,
      // then notable, and one is dropped if it would sit on top of another
      // (thresholds set close together).
      const LABEL_GAP = 28;
      const labelled = [];
      const byPriority = [marks[marks.length - 1], marks[0]].concat(marks.slice(1, -1));
      for (const [m] of marks) {
        const line = el('i', 'mark');
        line.style.left = xOf(m) + 'px';
        frag.append(line);
      }
      for (const [m, label] of byPriority) {
        const x = xOf(m);
        if (labelled.some((taken) => Math.abs(taken - x) < LABEL_GAP)) continue;
        labelled.push(x);
        const lab = el('span', null, label);
        lab.style.left = x + 'px';
        axis.append(lab);
      }
      // Normal ticks first so the outliers paint on top.
      const ordered = rows
        .filter((r) => r && typeof r.multiple === 'number' && isFinite(r.multiple))
        .sort((p, q) => (p.tier === 'normal' ? 0 : 1) - (q.tier === 'normal' ? 0 : 1));
      for (const r of ordered) {
        const x = xOf(r.multiple);
        const t = el('i', 't' + (r.tier !== 'normal' ? ' ' + r.tier : ''));
        t.style.left = (r.tier === 'viral' ? x - 1 : x) + 'px';
        t.style.setProperty('--d', Math.round(timing.sweepStart + (x / W) * timing.sweepMs) + 'ms');
        frag.append(t);
        if (r.tier !== 'normal' && typeof r.code === 'string' && CODE_RE.test(r.code)) {
          tickEls.set(r.code, t);
          const hit = el('button', 'hit');
          hit.type = 'button';
          hit.style.left = x + 'px';
          hit.setAttribute('aria-label', fmtMultiple(r.multiple) + ' typical, ' + fmtCount(r.views) + ' views. Show on the grid');
          const code = r.code;
          hit.addEventListener('mouseenter', () => setHot(code));
          hit.addEventListener('mouseleave', () => { if (hotCode === code) setHot(null); });
          hit.addEventListener('focus', () => setHot(code));
          hit.addEventListener('blur', () => { if (hotCode === code) setHot(null); });
          hit.addEventListener('click', () => call('onLocate', code));
          frag.append(hit);
        }
      }
      plot.append(frag);
      if (hotCode && tickEls.has(hotCode)) tickEls.get(hotCode).classList.add('hot');
      const n = ordered.length;
      plot.setAttribute('aria-label', n
        ? n + ' reels by multiple of typical views, log scale. ' + ordered.filter((r) => r.tier !== 'normal').length + ' at or above the notable or viral line.'
        : 'No reels to plot yet');
    }

    // ---------- render ----------

    function applyVisibility() {
      const kind = vm && vm.context ? vm.context.kind : 'other';
      const on = !destroyed && userVisible && (kind === 'reels' || kind === 'profile');
      host.style.setProperty('display', on ? 'block' : 'none', 'important');
    }

    function render(viewModel) {
      if (destroyed || !viewModel) return;
      vm = viewModel;
      applyVisibility();
      const ctx = vm.context || { kind: 'other', username: null };
      const s = vm.settings || {};
      const a = vm.analysis || null;
      const sc = vm.scan || { running: false, count: 0, target: 0, lastReason: null };
      const username = typeof ctx.username === 'string' ? ctx.username : '';

      if (ctx.kind === 'profile') {
        show(card, true); show(pill, false); show(panel, false);
        setText(cardText, 'Open the Reels tab to analyse @' + username + '.');
        if (USER_RE.test(username)) {
          setAttr(cardLink, 'href', '/' + username + '/reels/');
          show(cardLink, true);
        } else {
          show(cardLink, false);
        }
        return;
      }
      if (ctx.kind !== 'reels') return;
      show(card, false);

      const outliers = a && a.sufficient && Array.isArray(a.outliers) ? a.outliers : [];
      const viralRows = outliers.filter((r) => r && r.tier === 'viral');
      const notableRows = outliers.filter((r) => r && r.tier === 'notable');

      // collapsed tab
      const collapsed = !!s.panelCollapsed;
      show(pill, collapsed);
      show(panel, !collapsed);
      if (sc.running) setText(pillText, 'scanning ' + sc.count + ' / ' + sc.target);
      else setText(pillText, viralRows.length + ' viral');
      setAttr(pill, 'data-zero', !sc.running && viralRows.length === 0);
      pillCur.classList.toggle('blink', !!sc.running);
      if (collapsed) return; // the rest is patched on expand (render is called again)

      // header
      setText(userEl, username ? '@' + username : '');
      headCur.classList.toggle('blink', !!sc.running);

      // stats
      rollTypical.set(a ? a.median : null);
      rollAvg.set(a ? a.mean : null);
      rollMax.set(a ? a.max : null);
      rollCount.set(a ? a.count : 0);

      drawStrip(a, s);

      // scan control
      show(scanIdle, !sc.running);
      show(scanRun, !!sc.running);
      if (shadow.activeElement !== targetInput && !timers.scanTarget) {
        const t = String(s.scanTarget);
        if (targetInput.value !== t) targetInput.value = t;
      }
      syncScanLabel();
      if (sc.running) {
        const target = Math.max(1, Number(sc.target) || 1);
        const count = Math.max(0, Number(sc.count) || 0);
        setText(progNum, count + ' / ' + target);
        setAttr(bar, 'aria-valuemax', target);
        setAttr(bar, 'aria-valuenow', Math.min(count, target));
        const pct = Math.min(100, (count / target) * 100).toFixed(1) + '%';
        if (barFill.style.width !== pct) barFill.style.width = pct;
      }
      let statusText = '';
      if (!sc.running) {
        if (sc.lastReason === 'target') statusText = 'scanned ' + sc.count + ' reels';
        else if (sc.lastReason === 'end') statusText = 'reached the end of the profile: ' + sc.count + ' reels';
        else if (sc.lastReason === 'stopped') statusText = 'stopped at ' + sc.count + ' reels';
      }
      setText(status, statusText);
      status.classList.toggle('quiet', !sc.running && sc.lastReason === 'target');

      // list
      const vMul = fmtSetting(s.viralMultiple);
      let emptyText = '';
      if (!a) emptyText = 'Reading view counts from this page.';
      else if (!a.sufficient) emptyText = 'Need at least ' + (s.minSample || 5) + ' reels to judge. Scroll or scan to load more.';
      else if (!outliers.length) emptyText = 'No reel is ' + vMul + ' above typical here. Scan further back or lower the threshold.';
      setText(empty, emptyText);
      show(empty, !!emptyText);

      const seen = new Set();
      const nV = reconcile(viralList, viralRows, 0, seen);
      const nN = reconcile(notableList, notableRows, nV, seen);
      for (const code of Array.from(rowEls.keys())) {
        if (!seen.has(code)) {
          if (hotCode === code) setHot(null);
          rowEls.get(code).li.remove();
          rowEls.delete(code);
        }
      }
      show(viralHead.h, nV > 0);
      show(viralList, nV > 0);
      setText(viralHead.n, nV);
      setText(viralHead.r, a && a.viralThreshold != null ? fmtCount(a.viralThreshold) + '+ views' : '');
      show(notableHead.h, nN > 0);
      show(notableList, nN > 0);
      setText(notableHead.n, nN);
      setText(notableHead.r, a && a.notableThreshold != null ? fmtCount(a.notableThreshold) + '+ views' : '');

      // settings (never overwrite what the user is editing)
      for (const [key, input] of [['viralMultiple', viralInput], ['notableMultiple', notableInput]]) {
        if (shadow.activeElement !== input && !timers[key]) {
          const v = String(s[key]);
          if (input.value !== v) input.value = v;
        }
      }
      syncNotableUnit();
      if (shadow.activeElement !== dimInput && dimInput.checked !== !!s.dimOthers) dimInput.checked = !!s.dimOthers;
      if (shadow.activeElement !== allInput && allInput.checked !== !!s.showAll) allInput.checked = !!s.showAll;

      // footer
      const canExport = !!(a && Array.isArray(a.rows) && a.rows.length);
      copyBtn.disabled = !canExport || typeof RO.toClipboardText !== 'function';
      csvBtn.disabled = !canExport || typeof RO.toCsv !== 'function';
      replayBtn.disabled = !(a && a.sufficient) || !!sc.running;
    }

    // The panel's half of the reveal: strip ticks draw in left to right and
    // the outlier rows stamp in one by one, in time with the grid sweep.
    function reveal(timing) {
      if (destroyed || reducedMotion() || panel.hidden || !host.isConnected) return;
      const t = Object.assign({}, DEFAULT_TIMING, timing || {});
      const rows = [];
      for (const li of viralList.children) rows.push(li);
      for (const li of notableList.children) rows.push(li);
      rows.forEach((li, i) => {
        li.style.setProperty('--d', Math.round(t.sweepStart + ((i + 1) / (rows.length + 1)) * t.sweepMs) + 'ms');
      });
      strip.classList.remove('drawing');
      list.classList.remove('stamping');
      void strip.offsetWidth; // restart the animations
      strip.classList.add('drawing');
      list.classList.add('stamping');
      clearTimeout(revealTimer);
      revealTimer = setTimeout(() => {
        strip.classList.remove('drawing');
        list.classList.remove('stamping');
      }, t.sweepStart + t.sweepMs + 400);
    }

    function setVisible(on) {
      userVisible = !!on;
      applyVisibility();
    }

    function isVisible() {
      return host.style.display !== 'none' && host.isConnected;
    }

    function destroy() {
      destroyed = true;
      for (const k of Object.keys(timers)) clearTimeout(timers[k]);
      clearTimeout(copyResetTimer);
      clearTimeout(revealTimer);
      for (const r of [rollTypical, rollAvg, rollMax, rollCount]) r.stop();
      rowEls.clear();
      tickEls.clear();
      host.remove();
    }

    return { render, reveal, setVisible, isVisible, destroy };
  }

  RO.createPanel = createPanel;
  if (typeof module === 'object' && module.exports) module.exports = { createPanel };
})();
