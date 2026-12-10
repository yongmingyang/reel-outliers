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

  const SVG_NS = 'http://www.w3.org/2000/svg';
  function svgIcon(paths, viewBox) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', viewBox || '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    for (const d of paths) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }

  // ---------- stylesheet ----------

  const CSS = `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }

.root {
  /* Palette. Tier colours are mirrored in content.css. */
  --ro-surface: #18202B;
  --ro-raised: #212B38;
  --ro-sunken: #121821;
  --ro-line: #2E3A4A;
  --ro-ink: #E9EDF3;
  --ro-muted: #93A0B2;
  --ro-faint: #66748A;
  --ro-viral: #FFC21A;
  --ro-viral-ink: #141A22;
  --ro-notable: #7FB2FF;
  --ro-focus: #E9EDF3;

  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 13px;
  line-height: 1.4;
  color: var(--ro-ink);
  -webkit-font-smoothing: antialiased;
  text-align: left;
}

button, input, a { font: inherit; color: inherit; }
button { cursor: pointer; }
:focus { outline: none; }
:focus-visible { outline: 2px solid var(--ro-focus); outline-offset: 2px; }
.num { font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1; }

/* ----- shared surface ----- */
.panel, .card, .pill {
  background: var(--ro-surface);
  border: 1px solid var(--ro-line);
  box-shadow: 0 12px 32px rgba(5, 8, 12, 0.45), 0 2px 6px rgba(5, 8, 12, 0.35);
}

/* ----- profile card ----- */
.card {
  width: 280px;
  border-radius: 10px;
  padding: 12px 14px;
  display: flex;
  gap: 10px;
  align-items: flex-start;
}
.card > svg { width: 16px; height: 16px; flex: none; margin-top: 2px; }
.card p { margin: 0 0 4px; color: var(--ro-ink); overflow-wrap: anywhere; }
.card a {
  display: inline-flex; align-items: center; min-height: 28px;
  color: var(--ro-viral); text-decoration: underline; text-underline-offset: 3px;
  font-weight: 600;
}

/* ----- collapsed pill ----- */
.pill {
  display: inline-flex; align-items: center; gap: 8px;
  min-height: 34px; padding: 0 14px 0 10px;
  border-radius: 17px;
  font-size: 13px; font-weight: 600;
  color: var(--ro-ink);
}
.pill:hover { background: var(--ro-raised); }
.pill .dot { width: 10px; height: 10px; border-radius: 2px; background: var(--ro-viral); }
.pill[data-zero] .dot { background: var(--ro-faint); }

/* ----- full panel ----- */
.panel {
  width: 320px;
  max-height: 70vh;
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  overflow: hidden auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--ro-line) transparent;
}

.head {
  display: flex; align-items: center; gap: 8px;
  padding: 8px 8px 8px 14px;
  border-bottom: 1px solid var(--ro-line);
  flex: none;
}
.brand { display: flex; align-items: center; gap: 7px; font-weight: 650; font-size: 13px; letter-spacing: 0.005em; white-space: nowrap; }
.brand svg { width: 16px; height: 16px; flex: none; }
.user {
  color: var(--ro-muted); min-width: 0; flex: 1;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.icon-btn {
  flex: none; width: 30px; height: 30px; border-radius: 7px;
  display: inline-flex; align-items: center; justify-content: center;
  background: transparent; border: 0; color: var(--ro-muted);
}
.icon-btn:hover { background: var(--ro-raised); color: var(--ro-ink); }
.icon-btn svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }

/* stats: the median is the hero, the rest is a small ledger beside it */
.stats {
  display: grid; grid-template-columns: auto 1fr; gap: 14px;
  padding: 14px 14px 10px;
  flex: none;
  margin: 0;
}
.hero { display: flex; flex-direction: column; justify-content: flex-end; min-width: 0; }
.hero dd { margin: 0; font-size: 30px; line-height: 1; font-weight: 650; letter-spacing: -0.02em; }
.hero dt { margin: 6px 0 0; color: var(--ro-muted); font-size: 12px; }
.ledger { display: grid; grid-template-columns: 1fr auto; column-gap: 10px; row-gap: 3px; align-content: end; margin: 0; }
.ledger dt { color: var(--ro-muted); font-size: 12px; margin: 0; white-space: nowrap; }
.ledger dd { margin: 0; text-align: right; font-weight: 600; font-size: 13px; }

.rules { padding: 0 14px 12px; margin: 0; list-style: none; flex: none; display: grid; gap: 2px; }
.rules li { display: flex; align-items: center; gap: 7px; color: var(--ro-muted); font-size: 12px; }
.rules b { color: var(--ro-ink); font-weight: 600; }
.swatch { width: 8px; height: 8px; border-radius: 2px; flex: none; }
.swatch.viral { background: var(--ro-viral); }
.swatch.notable { background: transparent; box-shadow: inset 0 0 0 1.5px var(--ro-notable); }

/* scan */
.scan { padding: 10px 14px; border-top: 1px solid var(--ro-line); flex: none; display: grid; gap: 8px; }
.scan-row { display: flex; gap: 8px; align-items: center; }
.target {
  display: inline-flex; align-items: center; gap: 6px;
  color: var(--ro-muted); font-size: 12px;
}
input[type="number"] {
  width: 64px; height: 30px; padding: 0 6px 0 8px;
  background: var(--ro-sunken); color: var(--ro-ink);
  border: 1px solid var(--ro-line); border-radius: 6px;
  font-variant-numeric: tabular-nums;
}
input[type="number"]:hover { border-color: #3C4A5E; }
input[type="number"]:focus-visible { outline-offset: 1px; }

.btn {
  min-height: 30px; padding: 0 12px; border-radius: 7px;
  border: 1px solid var(--ro-line); background: var(--ro-raised); color: var(--ro-ink);
  font-weight: 600; font-size: 12.5px; white-space: nowrap;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
}
.btn:hover:not(:disabled) { background: #2A3646; border-color: #3C4A5E; }
.btn:disabled { color: var(--ro-faint); cursor: default; background: transparent; }
.btn.primary { background: var(--ro-ink); color: var(--ro-viral-ink); border-color: var(--ro-ink); flex: 1; }
.btn.primary:hover:not(:disabled) { background: #FFFFFF; border-color: #FFFFFF; }

.progress-line { display: flex; align-items: center; gap: 10px; }
.progress-wrap { flex: 1; display: grid; gap: 5px; }
.progress-label { display: flex; justify-content: space-between; font-size: 12px; color: var(--ro-muted); }
.progress-label .num { color: var(--ro-ink); font-weight: 600; }
.bar { height: 4px; border-radius: 2px; background: var(--ro-sunken); overflow: hidden; }
.bar > i { display: block; height: 100%; width: 0; background: var(--ro-ink); transition: width 300ms ease; }

.status { margin: 0; font-size: 12px; color: var(--ro-muted); min-height: 0; }
.status:empty { display: none; }

/* outlier list */
.list {
  flex: 1 1 auto; min-height: 104px; overflow-y: auto; overscroll-behavior: contain;
  border-top: 1px solid var(--ro-line);
  padding: 6px 0 8px;
  scrollbar-width: thin; scrollbar-color: var(--ro-line) transparent;
}
.group-head {
  display: flex; align-items: baseline; gap: 6px;
  margin: 6px 14px 4px; font-size: 12px; font-weight: 600; color: var(--ro-ink);
}
.group-head .num { color: var(--ro-muted); font-weight: 500; }
.group-head.notable { color: var(--ro-muted); margin-top: 12px; }
ol { list-style: none; margin: 0; padding: 0; }

.row { display: flex; align-items: stretch; padding: 0 6px; }
.locate {
  flex: 1; min-width: 0; min-height: 44px;
  display: grid; grid-template-columns: 16px auto 1fr; align-items: center; column-gap: 8px;
  padding: 5px 6px; border: 0; border-radius: 7px; background: transparent; text-align: left;
}
.locate:hover { background: var(--ro-raised); }
.rank { color: var(--ro-faint); font-size: 12px; text-align: right; }
.mult {
  justify-self: start; min-width: 48px; text-align: center;
  padding: 3px 6px; border-radius: 4px; font-weight: 700; font-size: 13px; line-height: 16px;
}
.row[data-tier="viral"] .mult { background: var(--ro-viral); color: var(--ro-viral-ink); }
.row[data-tier="notable"] .mult { color: var(--ro-notable); box-shadow: inset 0 0 0 1px rgba(127,178,255,0.55); font-weight: 600; font-size: 12px; }
.figs { min-width: 0; display: grid; gap: 1px; }
.views { font-weight: 650; font-size: 14px; display: flex; align-items: center; gap: 6px; }
.views small { font-weight: 400; font-size: 12px; color: var(--ro-muted); }
.meta { font-size: 11.5px; color: var(--ro-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pin {
  font-size: 10.5px; font-weight: 600; color: var(--ro-muted);
  padding: 0 5px; border-radius: 3px; box-shadow: inset 0 0 0 1px var(--ro-line); line-height: 16px;
}
.row[data-tier="notable"] .views { font-size: 13px; font-weight: 600; color: #C9D2DE; }
.open {
  flex: none; width: 30px; display: inline-flex; align-items: center; justify-content: center;
  border-radius: 7px; color: var(--ro-faint);
}
.open:hover { background: var(--ro-raised); color: var(--ro-ink); }
.open svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }

.empty { margin: 8px 14px; color: var(--ro-muted); font-size: 12.5px; max-width: 34ch; }

/* settings */
details { border-top: 1px solid var(--ro-line); flex: none; }
summary {
  list-style: none; cursor: pointer; display: flex; align-items: center; gap: 8px;
  min-height: 34px; padding: 0 14px; color: var(--ro-muted); font-size: 12.5px; font-weight: 600;
}
summary::-webkit-details-marker { display: none; }
summary:hover { color: var(--ro-ink); }
summary svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.8; transition: transform 150ms ease; }
details[open] summary svg { transform: rotate(90deg); }
.fields { padding: 2px 14px 12px; display: grid; gap: 8px; }
.field { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12.5px; }
.field .ctl { display: inline-flex; align-items: center; gap: 6px; }
.field .unit { color: var(--ro-muted); font-size: 12px; min-width: 52px; }
.check { display: flex; align-items: center; gap: 8px; min-height: 28px; font-size: 12.5px; cursor: pointer; }
.check input { width: 16px; height: 16px; margin: 0; accent-color: var(--ro-viral); }

/* footer */
.foot { display: flex; gap: 8px; padding: 10px 14px 12px; border-top: 1px solid var(--ro-line); flex: none; }
.foot .btn { flex: 1; }

@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; animation: none !important; }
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

    // --- profile card ---
    const card = el('div', 'card');
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', 'Reel Outliers');
    const cardMark = brandMark();
    const cardBody = el('div');
    const cardText = el('p');
    const cardLink = el('a', null, 'Go to Reels');
    cardBody.append(cardText, cardLink);
    card.append(cardMark, cardBody);

    // --- collapsed pill ---
    const pill = el('button', 'pill');
    pill.type = 'button';
    pill.setAttribute('aria-label', 'Expand Reel Outliers panel');
    const pillDot = el('span', 'dot');
    const pillText = el('span', 'num');
    pill.append(pillDot, pillText);

    // --- full panel ---
    const panel = el('section', 'panel');
    panel.setAttribute('aria-label', 'Reel Outliers');

    const head = el('div', 'head');
    const brand = el('div', 'brand');
    brand.append(brandMark(), document.createTextNode('Reel Outliers'));
    const userEl = el('div', 'user');
    const collapseBtn = el('button', 'icon-btn');
    collapseBtn.type = 'button';
    collapseBtn.setAttribute('aria-label', 'Collapse panel');
    collapseBtn.setAttribute('title', 'Collapse');
    collapseBtn.appendChild(svgIcon(['M4 6.5l4 4 4-4']));
    head.append(brand, userEl, collapseBtn);

    // stats
    const stats = el('dl', 'stats');
    const hero = el('div', 'hero');
    const typicalVal = el('dd', 'num');
    hero.append(typicalVal, el('dt', null, 'Typical views (median)'));
    const ledger = el('div', 'ledger');
    const avgVal = el('dd', 'num');
    const maxVal = el('dd', 'num');
    const countVal = el('dd', 'num');
    ledger.append(
      el('dt', null, 'Average'), avgVal,
      el('dt', null, 'Top reel'), maxVal,
      el('dt', null, 'Reels scanned'), countVal,
    );
    stats.append(hero, ledger);

    const rules = el('ul', 'rules');
    const ruleViral = el('li');
    const ruleNotable = el('li');
    rules.append(ruleViral, ruleNotable);
    const ruleViralText = el('span');
    const ruleNotableText = el('span');
    ruleViral.append(el('span', 'swatch viral'), ruleViralText);
    ruleNotable.append(el('span', 'swatch notable'), ruleNotableText);

    // scan
    const scan = el('div', 'scan');
    const scanIdle = el('div', 'scan-row');
    const scanBtn = el('button', 'btn primary');
    scanBtn.type = 'button';
    const targetLabel = el('label', 'target');
    const targetInput = numberInput('scanTarget', 'Number of reels to scan');
    targetLabel.append(targetInput, document.createTextNode('reels'));
    scanIdle.append(scanBtn, targetLabel);

    const scanRun = el('div', 'progress-line');
    const progWrap = el('div', 'progress-wrap');
    const progLabel = el('div', 'progress-label');
    const progNum = el('span', 'num');
    progLabel.append(el('span', null, 'Scanning'), progNum);
    const bar = el('div', 'bar');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', 'Scan progress');
    bar.setAttribute('aria-valuemin', '0');
    const barFill = el('i');
    bar.appendChild(barFill);
    progWrap.append(progLabel, bar);
    const stopBtn = el('button', 'btn', 'Stop');
    stopBtn.type = 'button';
    scanRun.append(progWrap, stopBtn);

    const status = el('p', 'status');
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('role', 'status');
    scan.append(scanIdle, scanRun, status);

    // list
    const list = el('div', 'list');
    list.setAttribute('tabindex', '-1');
    const viralHead = el('div', 'group-head viral');
    const viralHeadCount = el('span', 'num');
    viralHead.append(el('span', null, 'Viral'), viralHeadCount);
    const viralList = el('ol');
    viralList.setAttribute('aria-label', 'Viral reels');
    const notableHead = el('div', 'group-head notable');
    const notableHeadCount = el('span', 'num');
    notableHead.append(el('span', null, 'Notable'), notableHeadCount);
    const notableList = el('ol');
    notableList.setAttribute('aria-label', 'Notable reels');
    const empty = el('p', 'empty');
    list.append(empty, viralHead, viralList, notableHead, notableList);

    // settings
    const details = el('details');
    const summary = el('summary');
    summary.append(svgIcon(['M6 4l4 4-4 4']), document.createTextNode('Thresholds and display'));
    const fields = el('div', 'fields');
    const viralInput = numberInput('viralMultiple', null);
    const notableInput = numberInput('notableMultiple', null);
    const notableUnit = el('span', 'unit');
    fields.append(
      field('Viral at', viralInput, el('span', 'unit', 'x typical')),
      field('Notable at', notableInput, notableUnit),
    );
    const dimLabel = el('label', 'check');
    const dimInput = document.createElement('input');
    dimInput.type = 'checkbox';
    dimLabel.append(dimInput, document.createTextNode('Dim other reels on the grid'));
    fields.append(dimLabel);
    details.append(summary, fields);

    // footer
    const foot = el('div', 'foot');
    const copyBtn = el('button', 'btn', 'Copy list');
    copyBtn.type = 'button';
    const csvBtn = el('button', 'btn', 'Export CSV');
    csvBtn.type = 'button';
    foot.append(copyBtn, csvBtn);

    panel.append(head, stats, rules, scan, list, details, foot);
    root.append(card, pill, panel);
    document.documentElement.appendChild(host);

    // ---------- state ----------
    let vm = null;
    let userVisible = true;
    let destroyed = false;
    const rowEls = new Map(); // code -> row parts
    const timers = {};
    let copyResetTimer = null;
    let copyBusy = false;

    // ---------- builders ----------

    function brandMark() {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');
      const bars = [[1.5, 10, 2.5, 4.5, '#5D6B80'], [5, 8.5, 2.5, 6, '#5D6B80'], [8.5, 2, 2.5, 12.5, '#FFC21A'], [12, 9.5, 2.5, 5, '#5D6B80']];
      for (const [x, y, w, h, fill] of bars) {
        const r = document.createElementNS(SVG_NS, 'rect');
        r.setAttribute('x', x); r.setAttribute('y', y);
        r.setAttribute('width', w); r.setAttribute('height', h);
        r.setAttribute('rx', 0.6); r.setAttribute('fill', fill);
        svg.appendChild(r);
      }
      return svg;
    }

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
      row.append(el('span', null, labelText), ctl);
      return row;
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
      setText(scanBtn, 'Scan latest ' + currentTarget());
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

    // ---------- events ----------

    collapseBtn.addEventListener('click', () => setCollapsed(true));
    pill.addEventListener('click', () => setCollapsed(false));
    scanBtn.addEventListener('click', startScan);
    stopBtn.addEventListener('click', () => call('onStop'));
    dimInput.addEventListener('change', () => {
      if (vm) vm = Object.assign({}, vm, { settings: Object.assign({}, vm.settings, { dimOthers: dimInput.checked }) });
      call('onSettingsChange', { dimOthers: dimInput.checked });
    });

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
      setText(copyBtn, ok ? 'Copied' : 'Copy failed');
      clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => setText(copyBtn, 'Copy list'), 1600);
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
      const rank = el('span', 'rank num');
      const mult = el('span', 'mult num');
      const figs = el('span', 'figs');
      const views = el('span', 'views num');
      const viewsNum = el('span');
      const viewsUnit = el('small', null, 'views');
      const pin = el('span', 'pin', 'Pinned');
      views.append(viewsNum, viewsUnit, pin);
      const meta = el('span', 'meta num');
      figs.append(views, meta);
      locate.append(rank, mult, figs);
      locate.addEventListener('click', () => call('onLocate', code));

      const open = el('a', 'open');
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      open.setAttribute('aria-label', 'Open reel in a new tab');
      open.setAttribute('title', 'Open reel in a new tab');
      open.appendChild(svgIcon(['M9.5 2.5h4v4', 'M13.5 2.5L7.5 8.5', 'M12 9.5v3.5a.5.5 0 0 1-.5.5h-8.5a.5.5 0 0 1-.5-.5v-8.5a.5.5 0 0 1 .5-.5h3.5']));
      const url = reelUrl(code);
      if (url) open.href = url;
      else open.hidden = true;

      li.append(locate, open);
      return { li, locate, rank, mult, viewsNum, pin, meta };
    }

    function updateRow(parts, row, index) {
      setAttr(parts.li, 'data-tier', row.tier);
      setText(parts.rank, index + 1);
      setText(parts.mult, fmtMultiple(row.multiple));
      setText(parts.viewsNum, fmtCount(row.views));
      show(parts.pin, !!row.pinned);
      const bits = [];
      if (typeof row.likes === 'number') bits.push(fmtCount(row.likes) + ' likes');
      if (typeof row.comments === 'number') bits.push(fmtCount(row.comments) + ' comments');
      setText(parts.meta, bits.join(', '));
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
        setText(cardText, 'Open the Reels tab to analyse @' + username);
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

      // collapsed pill
      const collapsed = !!s.panelCollapsed;
      show(pill, collapsed);
      show(panel, !collapsed);
      if (sc.running) setText(pillText, 'Scanning ' + sc.count + ' / ' + sc.target);
      else setText(pillText, viralRows.length + ' viral');
      setAttr(pill, 'data-zero', viralRows.length === 0);
      if (collapsed) return; // the rest is patched on expand (render is called again)

      // header
      setText(userEl, username ? '@' + username : '');

      // stats
      setText(typicalVal, fmtCount(a ? a.median : null));
      setText(avgVal, fmtCount(a ? a.mean : null));
      setText(maxVal, fmtCount(a ? a.max : null));
      setText(countVal, a ? a.count : 0);

      const vMul = fmtSetting(s.viralMultiple);
      const haveMedian = !!(a && typeof a.median === 'number' && a.median > 0);
      setRule(ruleViralText, 'Viral', vMul + ' typical', haveMedian && a.viralThreshold != null ? fmtCount(a.viralThreshold) + '+ views' : null);
      const notableOn = Number(s.notableMultiple) > 0;
      show(ruleNotable, notableOn);
      if (notableOn) {
        setRule(ruleNotableText, 'Notable', fmtSetting(s.notableMultiple) + ' typical', haveMedian && a.notableThreshold != null ? fmtCount(a.notableThreshold) + '+ views' : null);
      }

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
        if (sc.lastReason === 'target') statusText = 'Scanned ' + sc.count + ' reels';
        else if (sc.lastReason === 'end') statusText = 'Reached the end of the profile: ' + sc.count + ' reels';
        else if (sc.lastReason === 'stopped') statusText = 'Stopped at ' + sc.count + ' reels';
      }
      setText(status, statusText);

      // list
      let emptyText = '';
      if (!a) emptyText = 'Reading view counts from this page…';
      else if (!a.sufficient) emptyText = 'Need at least ' + (s.minSample || 5) + ' reels to judge. Scroll or scan to load more.';
      else if (!outliers.length) emptyText = 'No reel is ' + vMul + ' above typical here. Scan further back or lower the threshold.';
      setText(empty, emptyText);
      show(empty, !!emptyText);

      const seen = new Set();
      const nV = reconcile(viralList, viralRows, 0, seen);
      const nN = reconcile(notableList, notableRows, nV, seen);
      for (const code of Array.from(rowEls.keys())) {
        if (!seen.has(code)) {
          rowEls.get(code).li.remove();
          rowEls.delete(code);
        }
      }
      show(viralHead, nV > 0);
      show(viralList, nV > 0);
      setText(viralHeadCount, nV);
      show(notableHead, nN > 0);
      show(notableList, nN > 0);
      setText(notableHeadCount, nN);

      // settings (never overwrite what the user is editing)
      for (const [key, input] of [['viralMultiple', viralInput], ['notableMultiple', notableInput]]) {
        if (shadow.activeElement !== input && !timers[key]) {
          const v = String(s[key]);
          if (input.value !== v) input.value = v;
        }
      }
      syncNotableUnit();
      if (shadow.activeElement !== dimInput && dimInput.checked !== !!s.dimOthers) dimInput.checked = !!s.dimOthers;

      // footer
      const canExport = !!(a && Array.isArray(a.rows) && a.rows.length);
      copyBtn.disabled = !canExport || typeof RO.toClipboardText !== 'function';
      csvBtn.disabled = !canExport || typeof RO.toCsv !== 'function';
    }

    // "<b>Viral</b> = 10x typical, 4.1M+ views" built without innerHTML.
    function setRule(span, name, rule, threshold) {
      const text = rule + (threshold ? ', ' + threshold : '');
      let b = span.firstChild;
      if (!b || b.nodeName !== 'B') {
        span.textContent = '';
        b = el('b', null, name);
        span.append(b, document.createTextNode(''));
      }
      setText(b, name);
      const tail = b.nextSibling;
      const t = ' = ' + text;
      if (tail.nodeValue !== t) tail.nodeValue = t;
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
      rowEls.clear();
      host.remove();
    }

    return { render, setVisible, isVisible, destroy };
  }

  RO.createPanel = createPanel;
  if (typeof module === 'object' && module.exports) module.exports = { createPanel };
})();
