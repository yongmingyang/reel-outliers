# Architecture

Reel Outliers is a Manifest V3 Chrome extension with **no build step and no
dependencies**. The repo root is the unpacked extension. Everything is plain
JavaScript that Chrome loads directly from `manifest.json`.

## What it does

On an Instagram profile's Reels tab (`https://www.instagram.com/<username>/reels/`):

1. Collects every reel's view count (plus likes and comments where available).
2. Works out the profile's **typical** views (median) and average (mean).
3. Flags reels at or above `viralMultiple` x median (default **10x**) as viral,
   and reels at or above `notableMultiple` x median (default 3x, 0 turns it off)
   as notable.
4. Highlights those tiles on the grid and lists them, ranked, in a floating panel
   with copy and CSV export.
5. A Scan button auto-scrolls the tab to load the latest N reels (default 60),
   then returns to where the user was.

## Where the numbers come from (verified against live instagram.com, Dec 2026)

Three sources, merged by reel shortcode (`code`):

| Source | What | Precision |
|---|---|---|
| Grid tiles in the DOM | which reels belong to this profile, abbreviated views ("44.5m") | rounded |
| `<script type="application/json">` blobs in the initial HTML | first page of reels | exact |
| XHR/fetch responses as the page paginates | later pages | exact |

**Tile markup** (class names are obfuscated and change, so never select on them):

```html
<div>
  <a role="link" href="/instagram/reel/DgvENhohMuK/">        <!-- may also be /reel/<code>/ -->
    <div style="background-image: url(...)"></div>             <!-- thumbnail -->
    <div>
      <div><div style><div><ul>                                <!-- hover overlay -->
        <li><span style><span>413k</span></span><span></span></li>    <!-- likes -->
        <li><span style><span>6,079</span></span><span></span></li>   <!-- comments -->
      </ul></div></div></div>
      <div><div style><div><div>
        <div><svg aria-label="View count icon" role="img">...</svg></div>
        <span style><span>44.5m</span></span>                  <!-- views -->
      </div></div></div></div>
    </div>
  </a>
</div>
```

The anchor is `position: static` and fills the tile (about 233x363). The
`aria-label` is localised, so it is a hint, not a guarantee. Counts are
abbreviated per locale (`44.5m`, `413k`, `6,079` in en-GB; `44.5M` in en-US).

**Embedded / network JSON**: reels are objects that carry a string `code` and a
numeric `play_count`, wherever they sit in the tree. Today's path is
`...data.xig_user_by_username.polaris_clips_connection.edges[].node`:

```json
{
  "pk": "3812345678901234567",
  "user": { "pk": "25025320", "id": "25025320" },
  "product_type": "clips",
  "like_and_view_counts_disabled": false,
  "comment_count": 6079,
  "like_count": 413074,
  "play_count": 44595845,
  "clips_tab_pinned_user_ids": [],
  "code": "DgvENhohMuK"
}
```

Older endpoints wrap the same fields as `items[].media.{code, play_count, ...}`.
Extraction therefore walks the whole tree instead of following a fixed path.

## Module layout

All files are classic scripts (no `import`/`export`). Each one is an IIFE that
hangs its API on a shared namespace and also exports it for Node tests:

```js
(() => {
  const RO = (globalThis.ReelOutliers = globalThis.ReelOutliers || {});
  function parseCount(text) { /* ... */ }
  RO.parseCount = parseCount;
  if (typeof module === 'object' && module.exports) module.exports = { parseCount };
})();
```

```
manifest.json
src/
  background.js            toolbar icon click -> toggle panel message
  lib/                     pure logic, no DOM, unit tested with node:test
    parse-count.js
    extract.js
    stats.js
    format.js
  content/
    interceptor.js         MAIN world, document_start. Forwards API responses.
    dom.js                 reads the Instagram page
    scanner.js             auto-scroll to load more reels
    highlight.js           marks outlier tiles on the grid
    panel.js               floating panel (shadow DOM)
    main.js                orchestration
    content.css            tile highlight styles (page-level CSS)
icons/
tests/
  unit/                    node --test
  harness/                 mock Instagram reels page + zero-dep dev server
  e2e/                     drives the harness in headless Chrome over DevTools
                           (run.js: checks; frames.js: PNG frames of the reveal and panel states)
  preview/                 static page for eyeballing panel and highlight states
```

## Contracts

### Shared types

```
ReelRecord {
  code: string            // shortcode, matches /^[A-Za-z0-9_-]+$/
  views: number | null
  likes: number | null
  comments: number | null
  pinned: boolean
  ownerId: string | null
  exact: boolean          // true when views came from JSON, false when parsed from tile text
}

Settings {                // RO.DEFAULT_SETTINGS, defined in lib/stats.js
  viralMultiple: 10
  notableMultiple: 3      // 0 disables the notable tier
  scanTarget: 60
  dimOthers: false
  minSample: 5            // fewer reels than this: show stats, flag nothing
  panelCollapsed: false
  showAll: false          // x-ray: every non-outlier tile shows its multiple too
}

Row = ReelRecord & {
  multiple: number | null // views / median, null when median is 0
  tier: 'viral' | 'notable' | 'normal'
}

Analysis {
  count: number           // reels that have numeric views
  sufficient: boolean     // count >= settings.minSample
  mean: number | null
  median: number | null
  max: number | null
  viralThreshold: number | null     // median * viralMultiple
  notableThreshold: number | null   // null when notableMultiple is 0
  rows: Row[]             // input order, only reels with numeric views
  outliers: Row[]         // viral + notable, views descending
  byCode: Map<string, Row>
}
```

### `src/lib/parse-count.js`
- `RO.parseCount(text: string) -> number | null`
  `"44.5m" -> 44500000`, `"413k" -> 413000`, `"6,079" -> 6079`, `"1.2B"`,
  `"12,3 K"` (comma decimal), `"1 234"`, `"1.2万"`, `"3亿"`, `"1,2 Mio."`,
  `"12 тыс."`, `"3,4 млн"`. Returns `null` for anything that is not a count.

### `src/lib/extract.js`
- `RO.extractReels(value: any) -> ReelRecord[]` deep-walks parsed JSON,
  de-duplicates by `code`, `exact: true`.
- `RO.extractReelsFromText(text: string) -> ReelRecord[]` tolerant
  `JSON.parse` (strips a leading `for (;;);`), returns `[]` on any failure.

### `src/lib/stats.js`
- `RO.DEFAULT_SETTINGS`
- `RO.normalizeSettings(partial) -> Settings` fills missing or invalid fields with the defaults
- `RO.mean(nums)`, `RO.median(nums)` (`null` for empty input)
- `RO.analyze(reels: ReelRecord[], settings: Settings) -> Analysis`

### `src/lib/format.js`
- `RO.formatCount(n) -> string` (`44595845 -> "44.6M"`, `413074 -> "413K"`, `6079 -> "6,079"`, `null -> "–"`)
- `RO.formatMultiple(x) -> string` (`12.44 -> "12.4x"`, `123.4 -> "123x"`, `null -> "–"`)
- `RO.reelUrl(code) -> "https://www.instagram.com/reel/<code>/"`
- `RO.toCsv(rows: Row[], username: string) -> string`, header
  `rank,username,code,url,views,multiple,tier,likes,comments,pinned`, sorted by views descending, RFC 4180 quoting.
- `RO.toClipboardText(analysis: Analysis, username: string) -> string` plain-text summary plus ranked outlier list.

### `src/content/interceptor.js` (MAIN world)
Self-contained, cannot see `RO`. Wraps `XMLHttpRequest` and `fetch`. When a
same-origin response body contains `"play_count"`, it keeps the text in a
bounded buffer (last 40) and posts it:

```js
window.postMessage({ source: 'reel-outliers', type: 'payload', text }, location.origin)
```

When it receives `{ source: 'reel-outliers', type: 'ready' }` it replays the
buffer (the isolated-world script loads later, at `document_idle`). It must
never break the page: every hook is wrapped in try/catch and falls through to
the original behaviour.

### `src/content/dom.js`
- `RO.dom.MESSAGE_SOURCE = 'reel-outliers'`
- `RO.dom.getPageContext(loc = location) -> { kind: 'reels' | 'profile' | 'other', username: string | null }`
  `/natgeo/reels/` is `reels`; `/natgeo/` (and `/natgeo/tagged/` etc.) is
  `profile`; reserved first segments (`explore`, `reels`, `reel`, `p`, `direct`,
  `accounts`, `stories`, ...) are `other`.
- `RO.dom.findTiles(root = document) -> Tile[]`, `Tile { code, anchor, views: number | null }`,
  one per unique code, document order.
- `RO.dom.readEmbeddedPayloads(doc = document) -> string[]` text of every
  `script[type="application/json"]` that mentions `"play_count"`.

### `src/content/scanner.js`
- `RO.createScanner({ getCount: () => number, onProgress: (state) => void }) -> { start(target) -> Promise<{ reason: 'target' | 'end' | 'stopped', count }>, stop(), isRunning() }`
  Scrolls the window to the bottom in human-paced steps (randomised
  900 to 1600 ms), stops at the target, when nothing new loads for 6 rounds, or
  on `stop()`, then restores the original scroll position.

### `src/content/highlight.js`
- `RO.highlight.apply(tiles: Tile[], analysis: Analysis | null, settings: Settings)` idempotent.
  Sets `data-ro-tier="viral|notable"` on the anchor and adds one
  `<span class="ro-badge" data-ro-x="12.4x"><i class="ro-burst"></i></span>`
  damage number (the text is drawn by CSS from `data-ro-x`, so the reveal's
  count-up only writes an attribute; the `<i>` is the critical starburst, made
  once with the badge and shown for viral only). Marks every
  tile it is given with `data-ro-tile`. Sets `data-ro-dim` on `<html>` when
  `settings.dimOthers` and there is at least one outlier, so the dim rule only
  ever touches grid tiles. When `settings.showAll` (or while the reveal plays)
  every other tile gets a `<span class="ro-xray" data-ro-x="0.8x">` plain number and
  `<html>` gets `data-ro-xray`. Removes its marks from tiles that no longer qualify.
- `RO.highlight.clear()` removes everything it added and stops a running reveal.
- `RO.highlight.flash(code)` scrolls that tile into view and locks target brackets on it, blinking (no-op when the tile is not mounted).
- `RO.highlight.setFocus(code | null)` puts target brackets
  (`data-ro-focus`) on one tile, used while a panel row or strip tick is hovered or focused.
- `RO.highlight.reveal() -> { sweepStart, sweepMs, bannerAt, total } | null`
  plays the hunt once (about 2.3 to 2.6 s). `html[data-ro-reveal]` steps
  `drop` (non-outliers dim) -> `hunt` -> `release` (dims lift, plain numbers
  float up and fade unless showAll). In `hunt`, the tiles in view are hit in
  reading order (rows top to bottom, then left to right, 26 to 58 ms apart, the
  whole ripple capped near 900 ms, with a 130 ms hit-stop after a viral reel
  and half that after a notable one): each gets `data-ro-hit` (its number pops,
  overshoots and shakes; a viral number slams in and counts up from 1.0x; the
  frame snaps on). Flashes, slashes, impact rings, sparkles, viral pillars of
  light and the finishing banner (`N VIRAL REELS!`, `N NOTABLE REELS`, or a
  quiet `NO CRITS THIS TIME`) are `<ro-fx>` elements in one fixed
  `<ro-fx-layer>`, all made at reveal start with their position and delay in
  inline custom properties, and removed at the end. One rAF loop; one batch
  of layout reads at the start; only tiles in the viewport animate. Returns
  `null` and does nothing when one is already playing, under
  `prefers-reduced-motion: reduce`, or when the analysis is not sufficient.
  Child nodes change only at the start and the end; during the animation it
  writes attributes only, so the page observer in main.js is not looped by it.
- `RO.highlight.isRevealing() -> boolean`, `RO.highlight.TIMING` (ms constants).

### `src/content/panel.js`
- `RO.createPanel({ onScan(target), onStop(), onSettingsChange(patch), onLocate(code), onFocusReel(code | null), onReplay() }) -> { render(viewModel), reveal(timing?), setVisible(bool), isVisible(), destroy() }`
  - `onFocusReel` fires when an outlier row or strip tick is hovered or focused
    (and with `null` when it is left); main.js forwards it to `RO.highlight.setFocus`.
  - `onReplay` fires from the footer's `replay` control; main.js plays the reveal.
  - `reveal(timing)` is the panel's half of the reveal: the stats roll up from
    zero, the EXP bar fills, the minimap's ticks draw in left to right and the
    outlier rows drop in one by one like loot, timed by `{ sweepStart, sweepMs }`
    from `RO.highlight.reveal()`. No-op under reduced motion.

```
ViewModel {
  context: { kind, username }
  analysis: Analysis | null
  settings: Settings
  scan: { running: boolean, count: number, target: number, lastReason: 'target' | 'end' | 'stopped' | null }
}
```

The panel owns CSV download and copy-to-clipboard (it has the analysis and the
username). It lives in a shadow root so Instagram's CSS cannot reach it.
Changing figures (typical, average, top reel, reels scanned) roll to their new
value over about 500 ms when they change. The EXP bar shows reels scanned
toward the scan target (`34 / 60 [56.67%]`), live while scanning. The
distribution strip, drawn as a dark minimap (one tick per reel on a log axis
of multiples, 0.1x to at least 40x), is rebuilt only when the multiples or
thresholds change.

**Visual system** (shared by panel.js and content.css): a homage to classic
2D MMO interfaces, drawn from scratch in CSS and inline SVG with system fonts;
no third-party assets, no remote resources.

| Token | Value | Use |
|---|---|---|
| title bar | `#8CC2F7` `#74AEEF` / `#4C86D4` `#2F62B0`, 1px white top highlight | glossy window title, collapsed chip |
| window edge | `#17294D` | window border, text outlines, plain-number outline |
| body / well | `#EAF1FA` / `#CFDCEC` with `#93A9C6` line and an inner shadow | panel body, stat well, settings well |
| text | `#27324A` (strong `#17294D`), muted `#52617E` | body copy on the pale body |
| primary button | `#FFD978` `#FFC24D` / `#F79A2A` `#F0791A`, border `#96450A`, white text outlined `#7A3A06` | Scan, Go to Reels, checked boxes |
| EXP bar | track `#121A33`, fill `#F2EE4A` to `#B4D41C` | scan progress |
| tooltip | `rgba(10, 18, 46, 0.92)` with a light inner line | group headers, empty states |
| rarity | gold `#FFC93C` (viral), sky `#5CC8FF` (notable) | grid frames, item slots, headers, minimap |
| damage | fill `#FFF06A` to `#FF8A1E`, outline `#5A1E00` | notable numbers |
| critical | fill `#FF7ADC` to `#C2125F`, outline `#3D0A3A`, starburst | viral numbers |
| plain | fill white to `#D5E1F3`, outline `#17294D` | x-ray numbers |

Damage numbers are two layers of the same text: a thick dark
`-webkit-text-stroke` outline behind, a `background-clip: text` gradient fill
with a thin light rim in front, tight negative letter-spacing so the glyphs
kiss. Type: `"Arial Rounded MT Bold", "Varela Round", "Nunito", "Arial Black"`
at 900 for numbers and the banner; `Tahoma, Verdana, "Segoe UI", Arial` at 11
to 13px for the UI. Fonts are used only if installed locally.

### `src/content/main.js`
Loads settings from `chrome.storage.local`, keeps a cache of every intercepted
`ReelRecord` by code, tracks which codes have appeared as tiles on the current
profile, re-analyses on DOM mutations (debounced), and resets when the SPA
navigates to another profile. Plays the reveal (grid and panel together) when
a scan finishes, when the panel's `replay` is pressed, and once per profile the
first time the analysis becomes sufficient; never while a scan is running or a
reveal is already playing.

## Rules for the code

- Treat everything read from the page or from `postMessage` as untrusted: build
  DOM with `textContent` and `createElement`, never `innerHTML` with page data.
- No network requests of our own. The extension only reads what Instagram's own
  page already loaded.
- No dependencies, no build step, no remote code.
