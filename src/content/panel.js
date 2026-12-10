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

  // Strip: log x axis from 0.1x to at least 40x.
  const STRIP_LO = 0.1;
  const STRIP_HI_MIN = 40;

  // Matches highlight.js so the panel moves in time with the grid's ripple.
  const DEFAULT_TIMING = { sweepStart: 160, sweepMs: 900 };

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
      // Roll up from zero to the current value (the reveal).
      replay() {
        if (target === null || reducedMotion() || !node.isConnected) return;
        from = 0;
        shown = 0;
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

  // A homage to classic 2D MMO game windows: glossy blue title bar, navy
  // border, pale blue-grey body, recessed wells, orange glossy buttons, an
  // EXP bar, dark navy tooltips with rarity colours. Drawn in CSS only.
  const SVG_CHECK = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3.5 8.5l3 3 6-7' fill='none' stroke='%237A3A06' stroke-width='4' stroke-linecap='round' stroke-linejoin='round'/%3E%3Cpath d='M3.5 8.5l3 3 6-7' fill='none' stroke='%23fff' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\")";

  const CSS = `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }

.root {
  /* Window chrome. The grid marks in content.css use the same values. */
  --bar-hi: #8CC2F7;
  --bar: #74AEEF;
  --bar-mid: #4C86D4;
  --bar-lo: #2F62B0;
  --edge: #17294D;
  --body: #EAF1FA;
  --well: #CFDCEC;
  --well-line: #93A9C6;
  --ink: #27324A;
  --ink-strong: #17294D;
  --muted: #52617E;
  --btn-hi: #FFD978;
  --btn: #FFC24D;
  --btn-lo: #F0791A;
  --btn-edge: #96450A;
  --exp-hi: #F2EE4A;
  --exp-lo: #B4D41C;
  --tip: rgba(10, 18, 46, 0.92);
  --rare: #5CC8FF;
  --unique: #FFC93C;
  --dmg-hi: #FFF06A;
  --dmg-lo: #FF8A1E;
  --dmg-edge: #5A1E00;
  --crit-hi: #FF7ADC;
  --crit-lo: #C2125F;
  --crit-edge: #3D0A3A;
  --ui: Tahoma, Verdana, "Segoe UI", Arial, sans-serif;
  --round: "Arial Rounded MT Bold", "Varela Round", "Nunito", "Arial Black", "Helvetica Neue", sans-serif;
  /* Small white text with a 1px dark outline, like window titles. */
  --outline-dark: 1px 0 0 var(--edge), -1px 0 0 var(--edge), 0 1px 0 var(--edge), 0 -1px 0 var(--edge), 1px 1px 0 var(--edge), -1px 1px 0 var(--edge), 1px -1px 0 var(--edge), -1px -1px 0 var(--edge);
  --outline-brown: 1px 0 0 #7A3A06, -1px 0 0 #7A3A06, 0 1px 0 #7A3A06, 0 -1px 0 #7A3A06, 1px 1px 0 #7A3A06, -1px 1px 0 #7A3A06, 1px -1px 0 #7A3A06, -1px -1px 0 #7A3A06;

  font: 400 12px/1.35 var(--ui);
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  -webkit-font-smoothing: antialiased;
  text-align: left;
}

button, input, a { font: inherit; color: inherit; letter-spacing: inherit; }
button { cursor: pointer; }
:focus { outline: none; }
:focus-visible { outline: 2px solid var(--edge); outline-offset: 2px; }

/* ----- window ----- */
.win {
  background: var(--body);
  border: 2px solid var(--edge);
  border-radius: 9px;
  overflow: hidden;
  box-shadow: 0 8px 22px rgba(10, 18, 46, 0.38), 0 2px 0 rgba(10, 18, 46, 0.25);
}
.head {
  flex: none;
  display: flex; align-items: center; gap: 8px;
  height: 34px; padding: 0 3px 0 10px;
  background: linear-gradient(180deg, var(--bar-hi) 0%, var(--bar) 46%, var(--bar-mid) 54%, var(--bar-lo) 100%);
  border-bottom: 1px solid var(--edge);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.8), inset 0 -1px 0 rgba(255, 255, 255, 0.18);
}
.head :focus-visible { outline-color: #fff; }
.brand { display: flex; align-items: center; gap: 7px; white-space: nowrap; min-width: 0; flex: 1; }
.title { font: 700 13px/1 var(--ui); color: #fff; text-shadow: var(--outline-dark); letter-spacing: 0.01em; }
.user {
  font: 700 11px/1 var(--ui); color: #E3F0FF; text-shadow: var(--outline-dark);
  min-width: 0; overflow: hidden; text-overflow: ellipsis;
}
/* A small gold star, the window's icon. */
.gem {
  flex: none; width: 15px; height: 15px;
  background: linear-gradient(180deg, #FFF6B0 0%, var(--unique) 45%, #E08A00 100%);
  clip-path: polygon(50% 2%, 62.3% 35%, 97.6% 36.5%, 70% 58.5%, 79.4% 92.5%, 50% 73%, 20.6% 92.5%, 30% 58.5%, 2.4% 36.5%, 37.7% 35%);
  filter: drop-shadow(0 0 0.5px var(--edge));
}
.gem.live { animation: ro-twinkle 900ms cubic-bezier(0.4, 0, 0.6, 1) infinite alternate; }
@keyframes ro-twinkle { from { transform: scale(1) rotate(0deg); } to { transform: scale(0.8) rotate(18deg); filter: brightness(1.3); } }

/* Square window button (minimise), 28px hit area around an 18px face. */
.icon-btn {
  flex: none; width: 28px; height: 28px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  background: transparent; border: 0;
}
.icon-btn::before {
  content: ""; width: 18px; height: 18px; border-radius: 3px;
  border: 1px solid var(--edge);
  background:
    linear-gradient(var(--edge), var(--edge)) 50% 11px / 8px 2px no-repeat,
    linear-gradient(180deg, #FFFFFF 0%, #DDE8F6 50%, #B9CBE4 51%, #CFDDF0 100%);
  box-shadow: inset 0 1px 0 #fff;
}
.icon-btn:hover::before { filter: brightness(1.06); border-color: #0B1730; }
.icon-btn:active::before { transform: translateY(1px); }

.body {
  flex: 1 1 auto; min-height: 0;
  display: flex; flex-direction: column; gap: 8px;
  padding: 9px 10px 10px;
  overflow: hidden auto;
  overscroll-behavior: contain;
  scrollbar-width: thin; scrollbar-color: var(--well-line) transparent;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.9);
}
.body > * { flex: none; }

/* A recessed well. */
.well {
  background: var(--well);
  border: 1px solid var(--well-line);
  border-radius: 5px;
  box-shadow: inset 0 1px 2px rgba(23, 41, 77, 0.28), inset 0 -1px 0 rgba(255, 255, 255, 0.55);
}

/* ----- profile card ----- */
.card { width: 300px; }
.card .body { gap: 10px; padding: 12px 12px 12px; }
.card p { margin: 0; font: 400 12.5px/1.45 var(--ui); color: var(--ink); overflow-wrap: anywhere; }
.card a.btn { align-self: flex-start; text-decoration: none; }

/* ----- collapsed chip: a quest notifier ----- */
.pill {
  display: inline-flex; align-items: center; gap: 7px;
  min-height: 34px; padding: 0 14px 0 10px;
  border: 2px solid var(--edge); border-radius: 17px;
  background: linear-gradient(180deg, var(--bar-hi) 0%, var(--bar) 46%, var(--bar-mid) 54%, var(--bar-lo) 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.8), 0 0 0 2px rgba(255, 201, 60, 0.85), 0 0 14px 3px rgba(255, 214, 90, 0.7), 0 4px 10px rgba(10, 18, 46, 0.35);
  font: 700 12px/1 var(--ui); color: #fff; text-shadow: var(--outline-dark);
  animation: ro-glow 1.8s cubic-bezier(0.4, 0, 0.6, 1) infinite alternate;
}
.pill:hover { filter: brightness(1.08); }
.pill:active { transform: translateY(1px); }
.pill:focus-visible { outline-color: var(--edge); outline-offset: 3px; }
.pill[data-zero] { animation: none; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.8), 0 4px 10px rgba(10, 18, 46, 0.35); }
.pill[data-zero] .gem { filter: grayscale(1) brightness(1.4) drop-shadow(0 0 0.5px var(--edge)); }
@keyframes ro-glow {
  from { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.8), 0 0 0 2px rgba(255, 201, 60, 0.85), 0 0 8px 1px rgba(255, 214, 90, 0.5), 0 4px 10px rgba(10, 18, 46, 0.35); }
  to { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.8), 0 0 0 2px rgba(255, 201, 60, 0.95), 0 0 16px 4px rgba(255, 214, 90, 0.8), 0 4px 10px rgba(10, 18, 46, 0.35); }
}

/* ----- full panel ----- */
.panel { width: 340px; display: flex; flex-direction: column; max-height: min(88vh, 800px); }

/* stat window */
.stats { padding: 3px 9px 8px; }
.stats dl { margin: 0; }
.stat {
  display: flex; align-items: baseline; justify-content: space-between; gap: 10px;
  padding: 4px 0; border-bottom: 1px solid rgba(147, 169, 198, 0.7);
}
.stat dt { margin: 0; font-weight: 700; color: #3E4D6C; }
.stat dd { margin: 0; font-weight: 700; color: var(--ink-strong); }
.stat.hero { align-items: center; padding: 6px 0 7px; }
.stat.hero dt { display: flex; flex-direction: column; gap: 2px; }
.stat.hero dt small { font: 400 10.5px/1 var(--ui); color: var(--muted); }
.stat.hero dd {
  font: 900 30px/1 var(--round); letter-spacing: -0.03em; white-space: nowrap;
  color: var(--ink-strong); text-shadow: 0 1px 0 rgba(255, 255, 255, 0.9);
}

/* EXP bar: reels scanned toward the scan target. */
.exp { display: flex; align-items: center; gap: 6px; margin-top: 8px; }
.exp-tag {
  flex: none; padding: 3px 4px 2px; border-radius: 3px;
  background: var(--edge); color: #FFF06A;
  font: 700 10px/1 var(--ui); letter-spacing: 0.03em;
}
.track {
  position: relative; flex: 1; height: 17px;
  background: linear-gradient(180deg, #121A33, #26304F);
  border: 1px solid #0B1226; border-radius: 4px;
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.6), 0 1px 0 rgba(255, 255, 255, 0.6);
  overflow: hidden;
}
.track > i {
  position: absolute; left: 0; top: 0; bottom: 0; width: 0;
  background: linear-gradient(180deg, #FCFAB0 0%, var(--exp-hi) 35%, #D7E33A 60%, var(--exp-lo) 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.7), 1px 0 0 rgba(0, 0, 0, 0.35);
  border-radius: 3px 0 0 3px;
  transition: width 300ms cubic-bezier(0.2, 0, 0, 1);
}
.track > span {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  font: 700 10.5px/1 var(--ui); color: #fff; text-shadow: var(--outline-dark); white-space: nowrap;
}
.stats.filling .track > i { animation: ro-fill 900ms cubic-bezier(0.25, 0.8, 0.3, 1) both; animation-delay: var(--d, 0ms); }
@keyframes ro-fill { from { width: 0; } }

/* the rule, in one or two lines */
.rules { display: grid; gap: 4px; margin: 0; padding: 0 2px; list-style: none; }
.rules li { display: flex; align-items: center; gap: 8px; color: var(--ink); }
.rules li b { color: var(--ink-strong); }
.rules .dmg { min-width: 38px; }

/* Damage numbers in the panel: the element's own text stays (transparent)
   for layout and screen readers; ::before is the thick outline and ::after
   the gradient fill with a light rim, both drawn from data-x. */
.dmg {
  position: relative; display: inline-block; isolation: isolate;
  font: 900 16px/1 var(--round); letter-spacing: -0.035em; white-space: nowrap;
  color: transparent;
  padding: 3px 3px 2px;
  --fill: linear-gradient(180deg, #FFFDD8 14%, var(--dmg-hi) 34%, #FFC23A 54%, var(--dmg-lo) 74%, #E8600C 88%);
  --edge-c: var(--dmg-edge);
}
.dmg::before, .dmg::after {
  content: attr(data-x); position: absolute; left: 3px; top: 3px;
}
.dmg::before { z-index: -1; color: var(--edge-c); -webkit-text-stroke: 4px var(--edge-c); }
.dmg::after {
  z-index: 1; color: transparent;
  background-image: var(--fill); -webkit-background-clip: text; background-clip: text;
  -webkit-text-stroke: 0.6px rgba(255, 252, 220, 0.85);
}
.dmg.crit {
  --fill: linear-gradient(180deg, #FFEAF9 14%, var(--crit-hi) 34%, #F03A9A 54%, var(--crit-lo) 74%, #8C0A4A 88%);
  --edge-c: var(--crit-edge);
}

/* minimap: the distribution strip in a dark well */
.strip {
  padding: 6px 8px 3px;
  background: linear-gradient(180deg, #13224A 0%, #0D1834 100%);
  border: 1px solid var(--edge); border-radius: 5px;
  box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.6), 0 1px 0 rgba(255, 255, 255, 0.7);
}
.plot { position: relative; height: 42px; border-bottom: 1px solid rgba(147, 169, 198, 0.45); }
.plot .mark { position: absolute; top: 0; bottom: 0; width: 0; border-left: 1px dashed rgba(200, 216, 240, 0.35); }
.plot .t {
  position: absolute; bottom: 0; width: 1px; height: 10px;
  background: #A9BCDD; opacity: 0.6;
  transform-origin: 50% 100%;
}
.plot .t.notable { background: var(--rare); opacity: 1; width: 2px; height: 20px; box-shadow: 0 0 4px rgba(92, 200, 255, 0.7); }
.plot .t.viral { background: linear-gradient(180deg, #FFF3A6, var(--unique)); opacity: 1; width: 2px; height: 26px; box-shadow: 0 0 5px rgba(255, 201, 60, 0.8); }
.plot .t.viral::before {
  content: ""; position: absolute; left: 50%; top: -11px; width: 12px; height: 12px; margin-left: -6px;
  background: linear-gradient(180deg, #FFF8C8, var(--unique) 55%, #E08A00);
  clip-path: polygon(50% 2%, 62.3% 35%, 97.6% 36.5%, 70% 58.5%, 79.4% 92.5%, 50% 73%, 20.6% 92.5%, 30% 58.5%, 2.4% 36.5%, 37.7% 35%);
}
.plot .t.hot { background: #fff; box-shadow: 0 0 6px #fff; }
.plot .t.viral.hot::before { background: #fff; }
.plot .hit {
  position: absolute; top: 0; bottom: -1px; width: 18px; margin-left: -8px;
  padding: 0; border: 0; background: transparent; z-index: 2;
}
.plot .hit:focus-visible { outline: 2px solid #fff; outline-offset: 0; }
.axis { position: relative; height: 15px; margin-top: 3px; font: 700 10px/1 var(--ui); color: #C2D2EE; }
.axis span { position: absolute; top: 0; transform: translateX(-50%); white-space: nowrap; }
.strip.drawing .t { animation: ro-tick 240ms cubic-bezier(0.1, 0.75, 0.25, 1.4) both; animation-delay: var(--d, 0ms); }
@keyframes ro-tick { from { transform: scaleY(0); } to { transform: scaleY(1); } }

/* scan */
.scan { display: grid; gap: 6px; }
.scan-row { display: flex; gap: 8px; align-items: center; }
.target { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); font-weight: 700; }
input[type="number"] {
  width: 54px; height: 30px; padding: 0 7px;
  background: #fff; color: var(--ink-strong);
  border: 1px solid #7D95B8; border-radius: 4px;
  box-shadow: inset 0 1px 2px rgba(23, 41, 77, 0.3);
  font: 700 12px/1 var(--ui);
  -moz-appearance: textfield; appearance: textfield;
}
input[type="number"]::-webkit-inner-spin-button,
input[type="number"]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
input[type="number"]:hover { border-color: var(--edge); }
input[type="number"]:focus-visible { outline-offset: 1px; }

/* Secondary button: blue-grey gloss. */
.btn {
  min-height: 30px; padding: 0 14px;
  border: 1px solid #5F789E; border-radius: 15px;
  background: linear-gradient(180deg, #FFFFFF 0%, #E6EEF8 48%, #CCDAEC 52%, #DCE6F3 100%);
  box-shadow: inset 0 1px 0 #fff, 0 1px 0 rgba(23, 41, 77, 0.25);
  color: var(--ink-strong); font: 700 12px/1 var(--ui); white-space: nowrap;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
}
.btn:hover:not(:disabled) { filter: brightness(1.04); border-color: var(--edge); }
.btn:active:not(:disabled) { transform: translateY(1px); box-shadow: inset 0 1px 2px rgba(23, 41, 77, 0.25); }
.btn:disabled { color: #8D9AB2; cursor: default; filter: saturate(0.5); }
/* Primary: orange gloss with outlined white text. */
.btn.primary {
  flex: 1; min-height: 32px; border-radius: 16px;
  border-color: var(--btn-edge);
  background: linear-gradient(180deg, var(--btn-hi) 0%, var(--btn) 46%, #F79A2A 54%, var(--btn-lo) 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.85), inset 0 -2px 0 rgba(150, 69, 10, 0.25), 0 1px 0 rgba(23, 41, 77, 0.3);
  color: #fff; font-size: 13px; text-shadow: var(--outline-brown);
}
.btn.primary:hover:not(:disabled) { filter: brightness(1.07); border-color: #7A3A06; }
.btn.primary:active:not(:disabled) { box-shadow: inset 0 1px 3px rgba(122, 58, 6, 0.5); }

.run { display: flex; align-items: center; gap: 8px; }
.run-label { flex: 1; font-weight: 700; color: var(--ink-strong); }
.dots::after { content: ""; display: inline-block; width: 1.2em; text-align: left; animation: ro-dots 1.2s steps(1, end) infinite; }
@keyframes ro-dots { 0% { content: ""; } 25% { content: "."; } 50% { content: ".."; } 75% { content: "..."; } }

.status { margin: 0; color: var(--muted); font-size: 11px; }
.status:empty { display: none; }
/* A scan that reached its target is already said by the EXP bar and by the
   reveal; keep it for screen readers only. */
.status.quiet { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* outlier list: loot */
.list {
  flex: 1 1 auto; min-height: 60px; overflow-y: auto; overscroll-behavior: contain;
  scrollbar-width: thin; scrollbar-color: var(--well-line) transparent;
  display: flex; flex-direction: column; gap: 5px;
  margin: 0 -2px; padding: 0 2px 2px;
}
.group-head {
  display: flex; align-items: center; gap: 7px;
  padding: 5px 9px; border-radius: 5px;
  background: var(--tip);
  border: 1px solid #05091A;
  box-shadow: inset 0 0 0 1px rgba(160, 190, 240, 0.28);
  font: 700 12px/1 var(--ui); color: #fff;
}
.group-head .star {
  width: 11px; height: 11px; background: currentColor;
  clip-path: polygon(50% 2%, 62.3% 35%, 97.6% 36.5%, 70% 58.5%, 79.4% 92.5%, 50% 73%, 20.6% 92.5%, 30% 58.5%, 2.4% 36.5%, 37.7% 35%);
}
.group-head.viral { color: var(--unique); }
.group-head.notable { color: var(--rare); }
.group-head .n { color: #fff; }
.group-head .rule-text { margin-left: auto; font-weight: 400; font-size: 11px; color: #C7D5EE; }
ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }

.row {
  display: flex; align-items: stretch;
  background: #F8FBFF; border: 1px solid #BCCCE2; border-radius: 5px;
  box-shadow: 0 1px 0 rgba(23, 41, 77, 0.08);
}
.locate {
  flex: 1; min-width: 0; min-height: 50px;
  display: grid; grid-template-columns: 54px 1fr; column-gap: 9px; row-gap: 3px; align-content: center;
  padding: 4px 0 4px 4px; border: 0; border-radius: 5px 0 0 5px;
  background: transparent; text-align: left;
}
.locate:focus-visible, .open:focus-visible { outline-offset: -2px; }
/* Item slot: a recessed dark square with a light bevel, framed by rarity. */
.slot {
  grid-row: 1 / span 2; align-self: center;
  width: 54px; height: 44px; border-radius: 4px;
  display: flex; align-items: center; justify-content: center;
  background: radial-gradient(circle at 50% 40%, #4A5264, #262B38 80%);
  border: 2px solid #11151F;
  box-shadow: inset 1px 1px 0 rgba(255, 255, 255, 0.28), inset -1px -1px 0 rgba(0, 0, 0, 0.5);
}
.row[data-tier="viral"] .slot { border-color: #C98A0A; box-shadow: inset 1px 1px 0 rgba(255, 240, 190, 0.5), inset -1px -1px 0 rgba(0, 0, 0, 0.5), 0 0 0 1px #4A2800; }
.row[data-tier="notable"] .slot { border-color: #2E8FD8; box-shadow: inset 1px 1px 0 rgba(210, 240, 255, 0.45), inset -1px -1px 0 rgba(0, 0, 0, 0.5), 0 0 0 1px #0C3762; }
.slot .dmg { font-size: 16px; letter-spacing: -0.05em; }
.views { color: var(--ink-strong); font-size: 13px; font-weight: 700; line-height: 1.2; white-space: nowrap; }
.views .u { color: var(--muted); font-weight: 400; font-size: 12px; }
.pin {
  display: inline-block; margin-left: 7px; padding: 2px 5px 1px; vertical-align: 1px;
  font: 700 9.5px/1 var(--ui); color: var(--ink-strong);
  background: #DCE6F3; border: 1px solid var(--well-line); border-radius: 3px;
}
.meta { color: var(--muted); font-size: 11px; line-height: 1.2; white-space: pre; overflow: hidden; text-overflow: ellipsis; }
.open {
  flex: none; display: inline-flex; align-items: center; align-self: center;
  min-height: 28px; margin: 0 6px 0 2px; padding: 0 9px;
  border: 1px solid #8DA3C4; border-radius: 14px;
  background: linear-gradient(180deg, #FFFFFF, #DCE6F3);
  color: var(--ink-strong); font-size: 11px; font-weight: 700; text-decoration: none;
}
.open:hover { border-color: var(--edge); filter: brightness(1.04); }
.row:hover, .row.hot { background: #FFF8D6; border-color: #E2B640; box-shadow: 0 0 0 1px rgba(255, 201, 60, 0.6), 0 0 8px rgba(255, 201, 60, 0.45); }
.list.stamping .row { animation: ro-loot 460ms linear both; animation-delay: var(--d, 0ms); }
.list.stamping .row .slot { animation: ro-slot 460ms cubic-bezier(0.2, 0, 0.6, 1) both; animation-delay: var(--d, 0ms); }
@keyframes ro-loot {
  0% { opacity: 0; transform: translateY(-22px) scale(0.96); animation-timing-function: cubic-bezier(0.55, 0, 0.9, 0.4); }
  10% { opacity: 1; }
  38% { transform: translateY(3px) scale(1, 0.96); animation-timing-function: cubic-bezier(0.2, 0.7, 0.4, 1); }
  56% { transform: translateY(-4px) scale(1); animation-timing-function: cubic-bezier(0.5, 0, 0.8, 0.5); }
  72% { transform: translateY(0); }
  84% { transform: translateY(-1px); }
  100% { opacity: 1; transform: none; }
}
@keyframes ro-slot {
  0%, 36% { filter: brightness(2.4); }
  100% { filter: none; }
}

.empty {
  margin: 0; padding: 9px 11px;
  font: 400 12px/1.45 var(--ui); color: #fff;
  background: var(--tip); border: 1px solid #05091A; border-radius: 5px;
  box-shadow: inset 0 0 0 1px rgba(160, 190, 240, 0.28);
}

/* settings */
details { border: 1px solid var(--well-line); border-radius: 5px; background: #F4F8FD; }
summary {
  list-style: none; cursor: pointer; display: flex; align-items: center; gap: 7px;
  min-height: 30px; padding: 0 9px; border-radius: 4px;
  font-weight: 700; color: var(--ink-strong);
}
summary::-webkit-details-marker { display: none; }
summary:hover { background: #E3ECF8; }
summary .chev {
  width: 0; height: 0; border-style: solid; border-width: 4.5px 0 4.5px 7px;
  border-color: transparent transparent transparent var(--ink-strong);
  transition: transform 140ms cubic-bezier(0.2, 0, 0, 1);
}
details[open] summary .chev { transform: rotate(90deg); }
.fields { margin: 0 8px 8px; padding: 5px 9px 6px; display: grid; gap: 4px; }
.field { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-weight: 700; color: #3E4D6C; }
.field .ctl { display: inline-flex; align-items: center; gap: 7px; font-weight: 400; }
.field input[type="number"] { height: 28px; }
.field .unit { color: var(--muted); min-width: 64px; }
.check { display: flex; align-items: center; gap: 9px; min-height: 28px; cursor: pointer; font: 400 12px/1.3 var(--ui); color: var(--ink); }
.check input {
  -webkit-appearance: none; appearance: none; flex: none;
  width: 18px; height: 18px; margin: 0;
  border: 1px solid #5F789E; border-radius: 4px;
  background: linear-gradient(180deg, #E3EBF5, #fff);
  box-shadow: inset 0 1px 2px rgba(23, 41, 77, 0.3);
  cursor: pointer;
}
.check input:checked {
  border-color: var(--btn-edge);
  background: ${SVG_CHECK} center / 14px 14px no-repeat, linear-gradient(180deg, var(--btn-hi), var(--btn) 46%, #F79A2A 54%, var(--btn-lo));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.8);
}

/* footer */
.foot { display: flex; gap: 6px; }
.foot .btn { min-height: 28px; padding: 0 11px; font-size: 11.5px; }
.foot .replay { margin-left: auto; }
.foot .replay .gem { width: 12px; height: 12px; }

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

    // Glossy title bar: star icon, window title, optional @user, buttons.
    function titleBar(withUser, button) {
      const h = el('div', 'head');
      const b = el('div', 'brand');
      const gem = el('span', 'gem');
      gem.setAttribute('aria-hidden', 'true');
      b.append(gem, el('span', 'title', 'Reel Outliers'));
      if (withUser) b.append(withUser);
      h.append(b);
      if (button) h.append(button);
      return { h, gem };
    }

    // A damage number: the text is the gradient fill, data-x feeds the outline.
    function setDmg(node, text, crit) {
      setText(node, text);
      setAttr(node, 'data-x', text);
      node.classList.toggle('crit', !!crit);
    }

    // --- profile card ---
    const card = el('div', 'card win');
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', 'Reel Outliers');
    const cardBody = el('div', 'body');
    const cardText = el('p');
    const cardLink = el('a', 'btn primary', 'Go to Reels');
    cardBody.append(cardText, cardLink);
    card.append(titleBar(null, null).h, cardBody);

    // --- collapsed chip ---
    const pill = el('button', 'pill');
    pill.type = 'button';
    pill.setAttribute('aria-label', 'Expand Reel Outliers panel');
    const pillGem = el('span', 'gem');
    pillGem.setAttribute('aria-hidden', 'true');
    const pillText = el('span');
    pill.append(pillGem, pillText);

    // --- full panel ---
    const panel = el('section', 'panel win');
    panel.setAttribute('aria-label', 'Reel Outliers');
    const userEl = el('span', 'user');
    const collapseBtn = el('button', 'icon-btn');
    collapseBtn.type = 'button';
    collapseBtn.setAttribute('aria-label', 'Minimise panel');
    collapseBtn.setAttribute('title', 'Minimise');
    const bar0 = titleBar(userEl, collapseBtn);
    const head = bar0.h;
    const headGem = bar0.gem;
    const body = el('div', 'body');
    panel.append(head, body);

    // stat window
    const stats = el('div', 'stats well');
    const dl = el('dl');
    const typicalVal = el('dd');
    typicalVal.setAttribute('title', 'Median views of the scanned reels');
    const avgVal = el('dd');
    const maxVal = el('dd');
    const countVal = el('dd');
    const statRow = (label, dd, title, hint) => {
      const d = el('div', 'stat' + (hint ? ' hero' : ''));
      const dt = el('dt', null, label);
      if (hint) dt.append(el('small', null, hint));
      dt.setAttribute('title', title);
      d.append(dt, dd);
      return d;
    };
    dl.append(
      statRow('Typical', typicalVal, 'Median views of the scanned reels', 'median views'),
      statRow('Average', avgVal, 'Average (mean) views'),
      statRow('Top reel', maxVal, 'Most viewed reel'),
      statRow('Reels scanned', countVal, 'Reels with a view count'),
    );
    const exp = el('div', 'exp');
    const expTag = el('span', 'exp-tag', 'EXP');
    expTag.setAttribute('aria-hidden', 'true');
    const bar = el('div', 'track');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', 'Reels scanned toward the scan target');
    bar.setAttribute('aria-valuemin', '0');
    const barFill = el('i');
    const progNum = el('span');
    bar.append(barFill, progNum);
    exp.append(expTag, bar);
    stats.append(dl, exp);
    const rollTypical = makeRoller(typicalVal, fmtCount);
    const rollAvg = makeRoller(avgVal, fmtCount);
    const rollMax = makeRoller(maxVal, fmtCount);
    const rollCount = makeRoller(countVal, fmtInt);

    // the rule
    const rules = el('ul', 'rules');
    const ruleLine = (crit) => {
      const li = el('li');
      const chip = el('span', 'dmg');
      chip.setAttribute('aria-hidden', 'true');
      const text = el('span');
      li.append(chip, text);
      rules.append(li);
      return { li, chip, text, crit };
    };
    const viralRule = ruleLine(true);
    const notableRule = ruleLine(false);

    // distribution strip (minimap)
    const strip = el('div', 'strip');
    const plot = el('div', 'plot');
    plot.setAttribute('role', 'img');
    const axis = el('div', 'axis');
    axis.setAttribute('aria-hidden', 'true');
    strip.append(plot, axis);

    // scan
    const scan = el('div', 'scan');
    const scanIdle = el('div', 'scan-row');
    const scanBtn = el('button', 'btn primary');
    scanBtn.type = 'button';
    const targetLabel = el('label', 'target');
    const targetInput = numberInput('scanTarget', 'Number of reels to scan');
    targetLabel.append(targetInput, document.createTextNode('reels'));
    scanIdle.append(scanBtn, targetLabel);

    const scanRun = el('div', 'run');
    const runLabel = el('span', 'run-label');
    runLabel.append(document.createTextNode('Scanning'), el('span', 'dots'));
    const stopBtn = el('button', 'btn', 'Stop');
    stopBtn.type = 'button';
    scanRun.append(runLabel, stopBtn);

    const status = el('p', 'status');
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('role', 'status');
    scan.append(scanIdle, scanRun, status);

    // list
    const list = el('div', 'list');
    list.setAttribute('tabindex', '-1');
    const groupHead = (tier, name) => {
      const h = el('div', 'group-head ' + tier);
      const star = el('span', 'star');
      star.setAttribute('aria-hidden', 'true');
      const n = el('span', 'n');
      const r = el('span', 'rule-text');
      h.append(star, el('span', null, name), n, r);
      return { h, n, r };
    };
    const viralHead = groupHead('viral', 'Viral');
    const viralList = el('ol');
    viralList.setAttribute('aria-label', 'Viral reels');
    const notableHead = groupHead('notable', 'Notable');
    const notableList = el('ol');
    notableList.setAttribute('aria-label', 'Notable reels');
    const empty = el('p', 'empty');
    list.append(empty, viralHead.h, viralList, notableHead.h, notableList);

    // settings
    const details = el('details');
    const summary = el('summary');
    summary.append(el('span', 'chev'), document.createTextNode('Settings'));
    const fields = el('div', 'fields well');
    const viralInput = numberInput('viralMultiple', null);
    const notableInput = numberInput('notableMultiple', null);
    const notableUnit = el('span', 'unit');
    fields.append(
      field('Viral at', viralInput, el('span', 'unit', 'x typical')),
      field('Notable at', notableInput, notableUnit),
    );
    const dimInput = checkbox(fields, 'Dim other reels on the grid');
    const allInput = checkbox(fields, 'Show every reel’s multiple');
    details.append(summary, fields);

    // footer
    const foot = el('div', 'foot');
    const copyBtn = el('button', 'btn link', 'Copy list');
    copyBtn.type = 'button';
    const csvBtn = el('button', 'btn link', 'Export CSV');
    csvBtn.type = 'button';
    const replayBtn = el('button', 'btn link replay');
    replayBtn.type = 'button';
    const replayGem = el('span', 'gem');
    replayGem.setAttribute('aria-hidden', 'true');
    replayBtn.append(replayGem, document.createTextNode('Replay'));
    replayBtn.setAttribute('title', 'Replay the reveal on the grid');
    foot.append(copyBtn, csvBtn, replayBtn);

    body.append(stats, rules, strip, scan, list, details, foot);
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
      const slot = el('span', 'slot');
      const mult = el('span', 'dmg mult');
      slot.append(mult);
      const views = el('span', 'views');
      const viewsNum = el('span');
      const pin = el('span', 'pin', 'pinned');
      views.append(viewsNum, el('span', 'u', ' views'), pin);
      const meta = el('span', 'meta');
      locate.append(slot, views, meta);
      locate.addEventListener('click', () => call('onLocate', code));

      const open = el('a', 'open', 'Open');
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
      setDmg(parts.mult, fmtMultiple(row.multiple), row.tier === 'viral');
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
      return 298; // 340 panel - 4 border - 20 body padding - 2 well border - 16 well padding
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

      // collapsed chip
      const collapsed = !!s.panelCollapsed;
      show(pill, collapsed);
      show(panel, !collapsed);
      if (sc.running) setText(pillText, 'scanning ' + sc.count + ' / ' + sc.target);
      else setText(pillText, viralRows.length + ' viral');
      setAttr(pill, 'data-zero', !sc.running && viralRows.length === 0);
      pillGem.classList.toggle('live', !!sc.running);
      if (collapsed) return; // the rest is patched on expand (render is called again)

      // header
      setText(userEl, username ? '@' + username : '');
      headGem.classList.toggle('live', !!sc.running);

      // stats
      rollTypical.set(a ? a.median : null);
      rollAvg.set(a ? a.mean : null);
      rollMax.set(a ? a.max : null);
      rollCount.set(a ? a.count : 0);

      // EXP bar: reels scanned toward the scan target, live while scanning.
      {
        const target = Math.max(1, Number(sc.running ? sc.target : s.scanTarget) || 1);
        const count = Math.max(0, Number(sc.running ? sc.count : a ? a.count : 0) || 0);
        const shown = Math.min(count, target);
        const pctNum = (shown / target) * 100;
        setText(progNum, shown + ' / ' + target + ' [' + pctNum.toFixed(2) + '%]');
        setAttr(bar, 'aria-valuemax', target);
        setAttr(bar, 'aria-valuenow', shown);
        const pct = pctNum.toFixed(2) + '%';
        if (barFill.style.width !== pct) barFill.style.width = pct;
      }

      // the rule, with the view thresholds once there is a median
      const vMul = fmtSetting(s.viralMultiple);
      const nOn = Number(s.notableMultiple) > 0;
      setDmg(viralRule.chip, vMul, true);
      setText(viralRule.text, a && a.viralThreshold != null
        ? 'Viral: ' + fmtCount(a.viralThreshold) + '+ views'
        : 'Viral: ' + vMul + ' typical views');
      show(notableRule.li, nOn);
      if (nOn) {
        setDmg(notableRule.chip, fmtSetting(s.notableMultiple), false);
        setText(notableRule.text, a && a.notableThreshold != null
          ? 'Notable: ' + fmtCount(a.notableThreshold) + '+ views'
          : 'Notable: ' + fmtSetting(s.notableMultiple) + ' typical views');
      }

      drawStrip(a, s);

      // scan control
      show(scanIdle, !sc.running);
      show(scanRun, !!sc.running);
      if (shadow.activeElement !== targetInput && !timers.scanTarget) {
        const t = String(s.scanTarget);
        if (targetInput.value !== t) targetInput.value = t;
      }
      syncScanLabel();
      let statusText = '';
      if (!sc.running) {
        if (sc.lastReason === 'target') statusText = 'Scanned ' + sc.count + ' reels';
        else if (sc.lastReason === 'end') statusText = 'Reached the end of the profile: ' + sc.count + ' reels';
        else if (sc.lastReason === 'stopped') statusText = 'Stopped at ' + sc.count + ' reels';
      }
      setText(status, statusText);
      status.classList.toggle('quiet', !sc.running && sc.lastReason === 'target');

      // list
      let emptyText = '';
      if (!a) emptyText = 'Reading view counts from this page…';
      else if (!a.sufficient) emptyText = 'Need at least ' + (s.minSample || 5) + ' reels to judge. Scroll or scan to load more.';
      else if (!outliers.length) emptyText = 'No crits yet: no reel is ' + vMul + ' typical here. Scan further back or lower the bar in Settings.';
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
      setText(viralHead.r, vMul + '+');
      show(notableHead.h, nN > 0);
      show(notableList, nN > 0);
      setText(notableHead.n, nN);
      setText(notableHead.r, fmtSetting(s.notableMultiple) + '+');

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

    // The panel's half of the reveal: the stats roll up from zero, the EXP
    // bar fills, the minimap ticks draw in left to right and the outlier rows
    // drop in one by one like loot, in time with the grid's ripple.
    function reveal(timing) {
      if (destroyed || reducedMotion() || panel.hidden || !host.isConnected) return;
      const t = Object.assign({}, DEFAULT_TIMING, timing || {});
      const rows = [];
      for (const li of viralList.children) rows.push(li);
      for (const li of notableList.children) rows.push(li);
      // Loot lands at uneven intervals: quick at first, then spaced out.
      rows.forEach((li, i) => {
        const k = (i + 1) / (rows.length + 1);
        li.style.setProperty('--d', Math.round(t.sweepStart + 120 + Math.pow(k, 0.8) * t.sweepMs) + 'ms');
      });
      for (const r of [rollTypical, rollAvg, rollMax, rollCount]) r.replay();
      stats.style.setProperty('--d', t.sweepStart + 'ms');
      for (const node of [strip, list, stats]) node.classList.remove('drawing', 'stamping', 'filling');
      void strip.offsetWidth; // restart the animations
      strip.classList.add('drawing');
      list.classList.add('stamping');
      stats.classList.add('filling');
      clearTimeout(revealTimer);
      revealTimer = setTimeout(() => {
        strip.classList.remove('drawing');
        list.classList.remove('stamping');
        stats.classList.remove('filling');
      }, t.sweepStart + t.sweepMs + 900);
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
