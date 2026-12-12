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

  // A neon-noir scan deck: a dark slab with cut corners and a hairline edge
  // that runs cyan to magenta, condensed display numerals, mono readouts, a
  // segmented progress bar, faint scanlines. Magenta is viral, cyan notable.
  // Drawn in CSS only, with whatever of the named fonts is installed.
  const SVG_CHECK = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3.5 8.5l3 3 6-7' fill='none' stroke='%23090A12' stroke-width='2.4' stroke-linecap='square'/%3E%3C/svg%3E\")";

  // Pip, the extension's own creature (sprites.js). Without it the spots stay empty.
  const pip = (coat, anim) => (RO.sprites && typeof RO.sprites.url === 'function' ? RO.sprites.url(coat, anim) : 'none');

  const CSS = `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }

.root {
  /* Neon-noir scan deck. The grid marks in content.css use the same values. */
  --void: #090A12;
  --deck: #10121E;
  --deck-2: #171B2D;
  --line: #2A3154;
  --line-hi: #46528F;
  --ink: #C3CCEA;
  --ink-strong: #F2F5FF;
  --muted: #7E88AD;
  --cy: #35E6FF;
  --mg: #FF2E88;
  --vi: #8A5CFF;
  --cy-glow: rgba(53, 230, 255, 0.55);
  --mg-glow: rgba(255, 46, 136, 0.6);
  --ui: "Avenir Next", "Segoe UI", "Helvetica Neue", Arial, sans-serif;
  --num: "DIN Condensed", "Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", Impact, sans-serif;
  --mono: "SF Mono", ui-monospace, Menlo, Consolas, "Liberation Mono", monospace;
  /* One cut corner, used on the window, buttons and tags. */
  --cut: 10px;

  font: 400 12px/1.35 var(--ui);
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  -webkit-font-smoothing: antialiased;
  text-align: left;
  /* The window is clipped to its cut corners, so its glow lives out here. */
  filter: drop-shadow(0 0 1px var(--cy-glow)) drop-shadow(0 10px 24px rgba(0, 0, 0, 0.6));
}

button, input, a { font: inherit; color: inherit; letter-spacing: inherit; }
button { cursor: pointer; }
:focus { outline: none; }
:focus-visible { outline: 2px solid var(--cy); outline-offset: 2px; }

/* ----- window ----- */
/* A dark slab with two cut corners. The 1px edge is the element's own
   background showing through its padding; ::after draws the edge along the
   two cuts and lays faint scanlines over everything. */
.win {
  position: relative;
  padding: 1px;
  background: linear-gradient(160deg, var(--cy) 0%, var(--line-hi) 22%, var(--line) 60%, var(--mg) 100%);
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut));
}
.win::after {
  content: ""; position: absolute; inset: 0; pointer-events: none; z-index: 5;
  background:
    linear-gradient(135deg, var(--cy) 0 8.3px, transparent 8.4px) 0 0 / 16px 16px no-repeat,
    linear-gradient(315deg, var(--mg) 0 8.3px, transparent 8.4px) 100% 100% / 16px 16px no-repeat,
    repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.028) 0 1px, transparent 1px 3px);
}
.head {
  flex: none;
  display: flex; align-items: center; gap: 8px;
  height: 34px; padding: 0 3px 0 14px;
  background: linear-gradient(90deg, #171B2F 0%, var(--deck) 70%);
  border-bottom: 1px solid var(--line);
  box-shadow: inset 0 -1px 0 rgba(53, 230, 255, 0.18);
}
.brand { display: flex; align-items: baseline; gap: 8px; white-space: nowrap; min-width: 0; flex: 1; }
.title {
  font: 700 17px/1 var(--num); letter-spacing: 0.06em; text-transform: uppercase;
  color: var(--ink-strong); text-shadow: 1px 0 0 var(--mg-glow), -1px 0 0 var(--cy-glow);
  transform: translateY(1px);
}
.user {
  font: 400 10.5px/1 var(--mono); color: var(--cy);
  min-width: 0; overflow: hidden; text-overflow: ellipsis;
}
/* The window's mark: a small lit diamond. */
.gem {
  flex: none; align-self: center; width: 9px; height: 9px;
  background: var(--mg);
  transform: rotate(45deg);
  box-shadow: 0 0 6px 1px var(--mg-glow);
}
.gem.live { animation: ro-twinkle 700ms steps(2, jump-none) infinite alternate; }
@keyframes ro-twinkle { from { opacity: 1; } to { opacity: 0.25; } }

/* Square window button (minimise), 28px hit area around an 18px face. */
.icon-btn {
  flex: none; width: 28px; height: 28px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  background: transparent; border: 0;
}
.icon-btn::before {
  content: ""; width: 18px; height: 18px;
  border: 1px solid var(--line-hi);
  background: linear-gradient(var(--ink), var(--ink)) 50% 11px / 8px 1.5px no-repeat, var(--void);
}
.icon-btn:hover::before { border-color: var(--cy); box-shadow: 0 0 6px var(--cy-glow); }
.icon-btn:active::before { transform: translateY(1px); }

.body {
  flex: 1 1 auto; min-height: 0;
  display: flex; flex-direction: column; gap: 9px;
  padding: 10px 10px 11px;
  background: var(--deck);
  overflow: hidden auto;
  overscroll-behavior: contain;
  scrollbar-width: thin; scrollbar-color: var(--line-hi) transparent;
}
.body > * { flex: none; }

/* A readout block: a hairline box with lit corner ticks. */
.well {
  background:
    linear-gradient(var(--cy), var(--cy)) 0 0 / 8px 1px no-repeat,
    linear-gradient(var(--cy), var(--cy)) 0 0 / 1px 8px no-repeat,
    linear-gradient(var(--cy), var(--cy)) 100% 100% / 8px 1px no-repeat,
    linear-gradient(var(--cy), var(--cy)) 100% 100% / 1px 8px no-repeat,
    var(--void);
  border: 1px solid var(--line);
}

/* ----- profile card ----- */
.card { width: 300px; display: flex; flex-direction: column; }
.card .body { gap: 10px; padding: 12px; }
.card p { margin: 0; font: 400 12.5px/1.45 var(--ui); color: var(--ink); overflow-wrap: anywhere; }
.card a.btn { align-self: flex-start; text-decoration: none; flex: none; }

/* ----- collapsed chip ----- */
.pill {
  display: inline-flex; align-items: center; gap: 9px;
  min-height: 34px; padding: 0 16px 0 13px;
  border: 1px solid var(--mg);
  background: var(--void);
  clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px);
  box-shadow: inset 0 0 12px rgba(255, 46, 136, 0.35);
  font: 700 15px/1 var(--num); letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-strong);
  animation: ro-glow 1.6s cubic-bezier(0.4, 0, 0.6, 1) infinite alternate;
}
.pill > span:last-child { transform: translateY(1px); }
.pill:hover { filter: brightness(1.2); }
.pill:active { transform: translateY(1px); }
.pill[data-zero] { animation: none; border-color: var(--line-hi); box-shadow: none; }
.pill[data-zero] .gem { background: var(--muted); box-shadow: none; }
@keyframes ro-glow {
  from { box-shadow: inset 0 0 6px rgba(255, 46, 136, 0.2); }
  to { box-shadow: inset 0 0 16px rgba(255, 46, 136, 0.6); }
}

/* ----- full panel ----- */
.panel { width: 340px; display: flex; flex-direction: column; max-height: min(88vh, 800px); }

/* stat readout */
.stats { padding: 4px 10px 9px; }
.stats dl { margin: 0; }
.stat {
  display: flex; align-items: baseline; justify-content: space-between; gap: 10px;
  padding: 4px 0; border-bottom: 1px solid rgba(42, 49, 84, 0.9);
}
.stat dt { margin: 0; font-weight: 500; color: var(--muted); }
.stat dd { margin: 0; font: 500 12px/1.35 var(--mono); color: var(--ink-strong); }
.stat.hero { align-items: center; padding: 5px 0 6px; }
.stat.hero dt { display: flex; flex-direction: column; gap: 2px; color: var(--ink); font-weight: 600; }
.stat.hero dt small { font: 400 10px/1 var(--mono); color: var(--muted); }
.stat.hero dd {
  font: 700 40px/0.9 var(--num); letter-spacing: 0.01em; white-space: nowrap;
  color: var(--ink-strong); text-shadow: 0 0 14px var(--cy-glow);
  transform: translateY(3px);
}

/* Progress: reels scanned toward the scan target, as lit segments. */
.exp { display: flex; align-items: center; gap: 7px; margin-top: 9px; transition: margin-top 220ms cubic-bezier(0.2, 0, 0, 1); }
/* While a scan runs the bar makes room for the scout walking along it. */
.stats.scanning .exp { margin-top: 21px; }
.exp-tag {
  flex: none; padding: 3px 5px 2px;
  border: 1px solid var(--cy); color: var(--cy);
  font: 700 9.5px/1 var(--mono); letter-spacing: 0.08em;
}
.rail { position: relative; flex: 1; min-width: 0; }
.rail .scout {
  position: absolute; bottom: 13px;
  left: clamp(-2px, calc(var(--p, 0) * 1% - 13px), calc(100% - 22px));
  transition: left 300ms cubic-bezier(0.2, 0, 0, 1);
  visibility: hidden;
}
.stats.scanning .scout { visibility: visible; }

/* Pip: a strip of held poses stepped through with background-position. */
.pip {
  flex: none; display: block; width: 24px; height: 30px;
  background: no-repeat 0 0 / 100% 100%;
  pointer-events: none;
}
.pip[data-s="plain-idle"] { background-image: ${pip('plain', 'idle')}; }
.pip[data-s="plain-hop"] { background-image: ${pip('plain', 'hop')}; }
.pip[data-s="plain-sleep"] { background-image: ${pip('plain', 'sleep')}; }
.pip[data-s="sky-still"] { background-image: ${pip('sky', 'still')}; }
.pip[data-s="gold-still"] { background-image: ${pip('gold', 'still')}; }
.pip[data-s$="-idle"] { background-size: 600% 100%; animation: ro-strip 3600ms steps(6, jump-none) infinite; }
.pip[data-s$="-hop"] { background-size: 400% 100%; animation: ro-strip 480ms steps(4, jump-none) infinite; }
.pip[data-s$="-sleep"] { background-size: 400% 100%; animation: ro-strip 3200ms steps(4, jump-none) infinite; }
@keyframes ro-strip { to { background-position: 100% 0; } }
/* A skin (the user's own image, skins/skins.js) fills the same box, whole. */
.pip[data-skin] { position: relative; background-size: contain; background-position: 50% 100%; animation: none; transform-origin: 50% 100%; }
.rail .scout[data-skin] { position: absolute; }
.scout[data-skin="left"] { scale: -1 1; }
/* A still image is moved in code: a few held poses, like the strips. */
.pip[data-motion][data-s$="-idle"] { animation: ro-m-idle 3600ms steps(1, end) infinite; }
.pip[data-motion][data-s$="-hop"] { animation: ro-m-hop 480ms steps(1, end) infinite; }
.pip[data-motion][data-s$="-sleep"] { animation: ro-m-sleep 3200ms steps(1, end) infinite; }
@keyframes ro-m-idle { 0%, 100% { transform: none; } 34% { transform: scale(1.05, 0.93); } 50% { transform: none; } 84% { transform: scale(1.02, 0.97); } 92% { transform: none; } }
@keyframes ro-m-hop { 0%, 100% { transform: scale(1.12, 0.82); } 25% { transform: translateY(-3px) scale(0.92, 1.1); } 50% { transform: translateY(-6px); } 75% { transform: translateY(-2px) scale(0.97, 1.04); } }
@keyframes ro-m-sleep { 0%, 100% { transform: scale(1.08, 0.86); } 50% { transform: scale(1.03, 0.93); } }
/* A strip of equal frames: the box takes one frame's shape (--ar). */
.pip[data-skin][data-frames] {
  width: auto; aspect-ratio: var(--ar, 4 / 5);
  background-size: calc(var(--n) * 100%) 100%; background-position: 0 0;
  animation: ro-strip var(--ms, 600ms) steps(var(--n), jump-none) infinite;
}
.pip[data-skin][data-frames][data-s$="-still"] { animation: none; }
/* Asleep: a small z drifts off any skin. */
.pip[data-skin][data-s$="-sleep"]::after {
  content: "z"; position: absolute; right: -5px; top: -3px;
  font: 700 11px/1 var(--mono); color: var(--cy);
  animation: ro-m-z 3200ms steps(1, end) infinite;
}
@keyframes ro-m-z { 0%, 100% { transform: none; } 50% { transform: translate(3px, -5px) scale(1.3); } }

.track {
  position: relative; height: 16px;
  background: var(--void);
  border: 1px solid var(--line-hi);
  overflow: hidden;
}
.track > i {
  position: absolute; left: 0; top: 2px; bottom: 2px; width: 0;
  background: repeating-linear-gradient(90deg, var(--cy) 0 5px, transparent 5px 7px);
  filter: drop-shadow(0 0 4px var(--cy-glow));
  transition: width 300ms cubic-bezier(0.2, 0, 0, 1);
}
/* The count sits on its own dark tab so the segments never run through it. */
.track > span {
  position: absolute; top: 0; bottom: 0; left: 50%; transform: translateX(-50%);
  display: flex; align-items: center; padding: 0 7px;
  background: var(--void);
  font: 700 10px/1 var(--mono); color: var(--ink-strong); white-space: nowrap;
}
.stats.filling .track > i { animation: ro-fill 900ms steps(18, end) both; animation-delay: var(--d, 0ms); }
@keyframes ro-fill { from { width: 0; } }

/* the rule, in one or two lines */
.rules { display: grid; gap: 5px; margin: 0; padding: 0 2px; list-style: none; }
.rules li { display: flex; align-items: center; gap: 9px; color: var(--ink); }
.rules li b { color: var(--ink-strong); }
.rules .dmg { min-width: 40px; }

/* Multiples in the panel: a lit number with a colour-split ghost. The
   element's own text stays (transparent) for layout and screen readers;
   ::before is the offset ghost and ::after the lit digits, from data-x. */
.dmg {
  position: relative; display: inline-block; isolation: isolate;
  font: 700 19px/1 var(--num); letter-spacing: 0.02em; white-space: nowrap;
  color: transparent;
  padding: 3px 3px 0;
  --fill: var(--cy);
  --ghost: var(--mg);
  --halo: var(--cy-glow);
}
.dmg::before, .dmg::after {
  content: attr(data-x); position: absolute; left: 3px; top: 3px;
}
.dmg::before { z-index: -1; color: var(--ghost); transform: translate(1.5px, 0.5px); opacity: 0.85; }
.dmg::after { z-index: 1; color: var(--fill); text-shadow: 0 0 8px var(--halo); }
.dmg.crit { --fill: #FF5FA4; --ghost: var(--cy); --halo: var(--mg-glow); }

/* signal strip: the distribution, one tick per reel on a faint grid */
.strip {
  padding: 6px 8px 3px;
  background:
    linear-gradient(rgba(70, 82, 143, 0.16) 1px, transparent 1px) 0 0 / 100% 11px,
    linear-gradient(90deg, rgba(70, 82, 143, 0.16) 1px, transparent 1px) 0 0 / 11px 100%,
    var(--void);
  border: 1px solid var(--line);
}
.plot { position: relative; height: 42px; border-bottom: 1px solid var(--line-hi); }
.plot .mark { position: absolute; top: 0; bottom: 0; width: 0; border-left: 1px dashed rgba(126, 136, 173, 0.45); }
.plot .t {
  position: absolute; bottom: 0; width: 1px; height: 10px;
  background: #8B95BA; opacity: 0.7;
  transform-origin: 50% 100%;
}
.plot .t.notable { background: var(--cy); opacity: 1; width: 2px; height: 20px; box-shadow: 0 0 6px var(--cy); }
.plot .t.viral { background: var(--mg); opacity: 1; width: 2px; height: 27px; box-shadow: 0 0 7px var(--mg); }
.plot .t.viral::before {
  content: ""; position: absolute; left: 50%; top: -8px; width: 7px; height: 7px; margin-left: -3.5px;
  background: #FFD5E7; transform: rotate(45deg);
  box-shadow: 0 0 6px 1px var(--mg);
}
.plot .t.hot { background: #fff; box-shadow: 0 0 8px #fff; }
.plot .t.viral.hot::before { background: #fff; }
.plot .hit {
  position: absolute; top: 0; bottom: -1px; width: 18px; margin-left: -8px;
  padding: 0; border: 0; background: transparent; z-index: 2;
}
.plot .hit:focus-visible { outline: 2px solid var(--cy); outline-offset: 0; }
.axis { position: relative; height: 15px; margin-top: 3px; font: 400 9.5px/1 var(--mono); color: var(--muted); }
.axis span { position: absolute; top: 1px; transform: translateX(-50%); white-space: nowrap; }
.strip.drawing .t { animation: ro-tick 200ms steps(3, end) both; animation-delay: var(--d, 0ms); }
@keyframes ro-tick { from { transform: scaleY(0); } to { transform: scaleY(1); } }

/* scan */
.scan { display: grid; gap: 6px; }
.scan-row { display: flex; gap: 8px; align-items: center; }
.target { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); font-weight: 500; }
input[type="number"] {
  width: 54px; height: 32px; padding: 0 7px;
  background: var(--void); color: var(--ink-strong);
  border: 1px solid var(--line-hi); border-radius: 0;
  font: 500 12px/1 var(--mono);
  -moz-appearance: textfield; appearance: textfield;
}
input[type="number"]::-webkit-inner-spin-button,
input[type="number"]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
input[type="number"]:hover { border-color: var(--cy); }
input[type="number"]:focus-visible { outline-offset: 1px; }

/* Secondary button: a hairline frame. */
.btn {
  min-height: 30px; padding: 0 13px;
  border: 1px solid var(--line-hi); border-radius: 0;
  background: var(--deck-2);
  color: var(--ink); font: 600 11.5px/1 var(--ui); white-space: nowrap;
  display: inline-flex; align-items: center; justify-content: center; gap: 7px;
}
.btn:hover:not(:disabled) { border-color: var(--cy); color: var(--ink-strong); box-shadow: inset 0 0 10px rgba(53, 230, 255, 0.18); }
.btn:active:not(:disabled) { transform: translateY(1px); }
.btn:disabled { color: #545D80; border-color: var(--line); cursor: default; }
/* Primary: a lit slab with one cut corner. */
.btn.primary {
  flex: 1; min-height: 32px;
  border: 0;
  background: var(--cy);
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - 9px), calc(100% - 9px) 100%, 0 100%);
  color: var(--void); font: 700 17px/1 var(--num); letter-spacing: 0.07em; text-transform: uppercase;
  padding-top: 2px;
}
.btn.primary:hover:not(:disabled) { background: #8CF2FF; color: var(--void); box-shadow: none; }
.btn.primary:focus-visible { outline: 0; background: #fff; }

.run { display: flex; align-items: center; gap: 8px; }
.run-label { flex: 1; font: 500 12px/1 var(--mono); color: var(--cy); }
.dots::after { content: ""; display: inline-block; width: 1.9em; text-align: left; animation: ro-dots 1.2s steps(1, end) infinite; }
@keyframes ro-dots { 0% { content: ""; } 25% { content: "."; } 50% { content: ".."; } 75% { content: "..."; } }

.status { margin: 0; color: var(--muted); font: 400 10.5px/1.3 var(--mono); }
.status:empty { display: none; }
/* A scan that reached its target is already said by the progress bar and by
   the reveal; keep it for screen readers only. */
.status.quiet { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* outlier list */
.list {
  flex: 1 1 auto; min-height: 60px; overflow-y: auto; overscroll-behavior: contain;
  scrollbar-width: thin; scrollbar-color: var(--line-hi) transparent;
  display: flex; flex-direction: column; gap: 5px;
  margin: 0 -2px; padding: 0 2px 2px;
}
.group-head {
  display: flex; align-items: center; gap: 8px;
  padding: 5px 9px 4px 8px;
  background: linear-gradient(90deg, rgba(255, 255, 255, 0.07), transparent 70%);
  border-left: 3px solid currentColor;
  font: 700 15px/1 var(--num); letter-spacing: 0.08em; text-transform: uppercase;
}
.group-head .pip { width: 18px; height: 22.5px; margin: -9px -1px -3px -2px; }
.group-head.viral { color: #FF5FA4; }
.group-head.notable { color: var(--cy); }
.group-head .n { color: var(--ink-strong); }
.group-head .rule-text { margin-left: auto; font: 400 10px/1 var(--mono); letter-spacing: 0; text-transform: none; color: var(--muted); }
ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }

.row {
  display: flex; align-items: stretch;
  background: var(--deck-2); border: 1px solid var(--line);
}
.locate {
  flex: 1; min-width: 0; min-height: 50px;
  display: grid; grid-template-columns: 56px 1fr; column-gap: 10px; row-gap: 3px; align-content: center;
  padding: 4px 0 4px 4px; border: 0;
  background: transparent; text-align: left;
}
.locate:focus-visible, .open:focus-visible { outline-offset: -2px; }
/* The multiple in a small dark tag, edged in the tier's colour. */
.slot {
  grid-row: 1 / span 2; align-self: center;
  width: 56px; height: 42px;
  display: flex; align-items: center; justify-content: center;
  background: var(--void);
  border: 1px solid var(--line-hi);
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - 7px), calc(100% - 7px) 100%, 0 100%);
}
.row[data-tier="viral"] .slot { border-color: var(--mg); box-shadow: inset 0 0 10px rgba(255, 46, 136, 0.35); }
.row[data-tier="notable"] .slot { border-color: var(--cy); box-shadow: inset 0 0 10px rgba(53, 230, 255, 0.25); }
.slot .dmg { font-size: 20px; }
.views { color: var(--ink-strong); font: 600 13px/1.2 var(--mono); white-space: nowrap; }
.views .u { color: var(--muted); font: 400 11.5px/1.2 var(--ui); }
.pin {
  display: inline-block; margin-left: 7px; padding: 2px 4px 1px; vertical-align: 1px;
  font: 400 9px/1 var(--mono); color: var(--vi);
  border: 1px solid var(--vi);
}
.meta { color: var(--muted); font-size: 11px; line-height: 1.2; white-space: pre; overflow: hidden; text-overflow: ellipsis; }
.open {
  flex: none; display: inline-flex; align-items: center; align-self: center;
  min-height: 28px; margin: 0 7px 0 2px; padding: 0 9px;
  border: 1px solid var(--line-hi);
  background: transparent;
  color: var(--ink); font-size: 11px; font-weight: 600; text-decoration: none;
}
.open:hover { border-color: var(--cy); color: var(--ink-strong); }
.row:hover, .row.hot { background: #1D2238; border-color: var(--cy); box-shadow: 0 0 10px rgba(53, 230, 255, 0.25); }
.row[data-tier="viral"]:hover, .row[data-tier="viral"].hot { border-color: var(--mg); box-shadow: 0 0 10px rgba(255, 46, 136, 0.3); }
/* Rows arrive like a signal locking on: a few hard steps, no easing. */
.list.stamping .row { animation: ro-loot 380ms steps(1, end) both; animation-delay: var(--d, 0ms); }
.list.stamping .row .slot { animation: ro-slot 380ms steps(1, end) both; animation-delay: var(--d, 0ms); }
@keyframes ro-loot {
  0% { opacity: 0; transform: translateX(-14px); }
  14% { opacity: 1; transform: translateX(6px); clip-path: inset(0 0 55% 0); }
  30% { transform: translateX(-3px); clip-path: inset(35% 0 0 0); }
  46% { transform: none; clip-path: none; opacity: 0.55; }
  62% { opacity: 1; }
  100% { opacity: 1; transform: none; }
}
@keyframes ro-slot {
  0%, 46% { filter: brightness(2.6) saturate(0.4); }
  62% { filter: none; }
  100% { filter: none; }
}

.empty {
  display: flex; align-items: center; gap: 10px;
  margin: 0; padding: 9px 11px 9px 9px;
  font: 400 12px/1.45 var(--ui); color: var(--ink);
  background: var(--void); border: 1px dashed var(--line-hi);
}
.empty p { margin: 0; flex: 1; min-width: 0; }
.empty .pip { width: 28px; height: 35px; margin: -6px 0 -2px; }

/* settings */
details { border: 1px solid var(--line); background: transparent; }
summary {
  list-style: none; cursor: pointer; display: flex; align-items: center; gap: 8px;
  min-height: 30px; padding: 0 9px;
  font-weight: 600; color: var(--ink);
}
summary::-webkit-details-marker { display: none; }
summary:hover { background: var(--deck-2); color: var(--ink-strong); }
summary .chev {
  width: 0; height: 0; border-style: solid; border-width: 4px 0 4px 6px;
  border-color: transparent transparent transparent var(--cy);
  transition: transform 140ms cubic-bezier(0.2, 0, 0, 1);
}
details[open] summary .chev { transform: rotate(90deg); }
.fields { margin: 0 8px 8px; padding: 6px 9px 7px; display: grid; gap: 5px; }
.field { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-weight: 500; color: var(--ink); }
.field .ctl { display: inline-flex; align-items: center; gap: 7px; font-weight: 400; }
.field input[type="number"] { height: 28px; }
.field .unit { color: var(--muted); min-width: 64px; }
.check { display: flex; align-items: center; gap: 9px; min-height: 28px; cursor: pointer; font: 400 12px/1.3 var(--ui); color: var(--ink); }
.check input {
  -webkit-appearance: none; appearance: none; flex: none;
  width: 18px; height: 18px; margin: 0;
  border: 1px solid var(--line-hi); border-radius: 0;
  background: var(--void);
  cursor: pointer;
}
.check input:hover { border-color: var(--cy); }
.check input:checked {
  border-color: var(--cy);
  background: ${SVG_CHECK} center / 14px 14px no-repeat, var(--cy);
  box-shadow: 0 0 8px var(--cy-glow);
}

/* footer */
.foot { display: flex; gap: 6px; }
.foot .btn { min-height: 28px; padding: 0 11px; font-size: 11px; }
.foot .replay { margin-left: auto; }
.foot .replay .gem { width: 7px; height: 7px; }
.foot .replay:disabled .gem { background: #545D80; box-shadow: none; }

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { transition: none !important; animation: none !important; }
}
`;

  function pipEl(strip, cls) {
    const node = el('i', 'pip' + (cls ? ' ' + cls : ''));
    node.setAttribute('aria-hidden', 'true');
    dress(node, strip);
    return node;
  }

  // Puts a Pip element in a pose: the built-in strip, or the user's own
  // image for that pose (skins/skins.js). Writes only when something changed.
  function dress(node, strip) {
    setAttr(node, 'data-s', strip);
    const sp = RO.sprites;
    const parts = strip.split('-');
    const sk = sp && typeof sp.skin === 'function' ? sp.skin(parts[0], parts[1]) : null;
    const key = sk ? [sk.url, sk.frames, sk.ms, sk.motion, sk.faces].join('|') : '';
    if (node.__roSkin === key) return;
    node.__roSkin = key;
    setAttr(node, 'data-skin', sk ? sk.faces : null);
    setAttr(node, 'data-motion', !!(sk && sk.motion));
    setAttr(node, 'data-frames', sk && sk.frames > 1 ? sk.frames : null);
    for (const p of ['background-image', '--n', '--ms', '--ar']) node.style.removeProperty(p);
    if (!sk) return;
    node.style.setProperty('background-image', sk.url);
    if (sk.frames > 1) {
      node.style.setProperty('--n', String(sk.frames));
      node.style.setProperty('--ms', sk.ms + 'ms');
      sp.frameRatio(sk, (r) => {
        if (node.__roSkin === key) node.style.setProperty('--ar', String(r));
      });
    }
  }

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

    // A multiple: data-x feeds the lit number and its ghost; crit means viral.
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
    const expTag = el('span', 'exp-tag', 'SCAN');
    expTag.setAttribute('aria-hidden', 'true');
    const bar = el('div', 'track');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', 'Reels scanned toward the scan target');
    bar.setAttribute('aria-valuemin', '0');
    const barFill = el('i');
    const progNum = el('span');
    bar.append(barFill, progNum);
    // The scout: Pip hops along the top of the bar at the fill's edge while a scan runs.
    const rail = el('div', 'rail');
    rail.append(bar, pipEl('plain-hop', 'scout'));
    exp.append(expTag, rail);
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
      // The rank's own Pip: crowned magenta for viral, cyan for notable.
      const n = el('span', 'n');
      const r = el('span', 'rule-text');
      h.append(pipEl(tier === 'viral' ? 'gold-still' : 'sky-still'), el('span', null, name), n, r);
      return { h, n, r };
    };
    const viralHead = groupHead('viral', 'Viral');
    const viralList = el('ol');
    viralList.setAttribute('aria-label', 'Viral reels');
    const notableHead = groupHead('notable', 'Notable');
    const notableList = el('ol');
    notableList.setAttribute('aria-label', 'Notable reels');
    const empty = el('div', 'empty');
    const emptyPip = pipEl('plain-idle');
    const emptyMsg = el('p');
    empty.append(emptyPip, emptyMsg);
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

      // Progress bar: reels scanned toward the scan target, live while scanning.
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
        const p = pctNum.toFixed(2);
        if (rail.style.getPropertyValue('--p') !== p) rail.style.setProperty('--p', p);
        stats.classList.toggle('scanning', !!sc.running);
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
      else if (!outliers.length) emptyText = 'No outliers yet: no reel is ' + vMul + ' typical here. Scan further back or lower the bar in Settings.';
      setText(emptyMsg, emptyText);
      // Asleep when the hunt came back with nothing; otherwise waiting.
      dress(emptyPip, a && a.sufficient ? 'plain-sleep' : 'plain-idle');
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
