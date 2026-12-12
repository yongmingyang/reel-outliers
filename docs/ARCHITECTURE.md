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
    sprites.js             Pip, the extension's own creature, as inline SVG strips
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
  tag (the text is drawn by CSS from `data-ro-x`, so the reveal's count-up only
  writes an attribute; the `<i>` is made once with the badge and is not drawn
  in the current look). Marks every
  tile it is given with `data-ro-tile`. Sets `data-ro-dim` on `<html>` when
  `settings.dimOthers` and there is at least one outlier, so the dim rule only
  ever touches grid tiles. When `settings.showAll` (or while the reveal plays)
  every other tile gets a `<span class="ro-xray" data-ro-x="0.8x">` plain number and
  `<html>` gets `data-ro-xray`. Removes its marks from tiles that no longer qualify.
  A viral tile also gets one `<span class="ro-pet">`, the crowned Pip, with its
  strip set as an inline `background-image`.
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
  quiet `NO OUTLIERS THIS TIME`) are `<ro-fx>` elements in one fixed
  `<ro-fx-layer>`, all made at reveal start with their position and delay in
  inline custom properties, and removed at the end. One rAF loop; one batch
  of layout reads at the start; only tiles in the viewport animate. Returns
  `null` and does nothing when one is already playing, under
  `prefers-reduced-motion: reduce`, or when the analysis is not sufficient.
  Child nodes change only at the start and the end; during the animation it
  writes attributes only, so the page observer in main.js is not looped by it.
- `RO.highlight.isRevealing() -> boolean`, `RO.highlight.TIMING` (ms constants).

### `src/content/sprites.js`
Pip, the extension's own creature, as inline SVG built from strings (no DOM,
no network, nothing read from the page). One silhouette, a rounded play-button
wedge with eyes and feet, in three coats: `plain` (white, the typical reel),
`sky` (cyan, notable) and `gold` (magenta with a cyan crown, viral). Each is
a dark shell lit along its edge, with lit eyes.
- `RO.sprites.svg(coat, anim) -> string` is the SVG source of one strip: 24 x 30
  frames side by side (the top 6 px is headroom for the hop and the crown).
- `RO.sprites.url(coat, anim) -> string` is that strip as a CSS `url("data:...")`
  value, cached.
- `RO.sprites.frames(anim) -> number`. Strips: `still` (1), `idle` (6: stand,
  breathe, blink), `hop` (4: crouch, launch, apex, fall), `sleep` (4).
- Unknown coats fall back to `plain`, unknown strips to `still`.
- `RO.sprites.skin(coat, anim) -> { src, url, frames, ms, motion, faces } | null`:
  the skins slot. `skins/skins.js` (loaded just before sprites.js) sets
  `RO.skins = { typical, notable, viral, faces }`. A slot is a file name
  inside `skins/`, a strip `{ file, frames, ms }`, or one of those per pose
  (`{ idle, hop, sleep }`, a missing pose falling back to idle). A valid name
  (one plain image file, no folders) becomes a `chrome.runtime.getURL` url.
  panel.js (`dress`) and highlight.js set it as the inline background and tag
  the element: `data-skin` / `data-ro-skin` (which way the art looks, so it
  can be turned), `data-frames` / `data-ro-frames` for a strip (stepped with
  the same `ro-strip` keyframes, the box taking one frame's shape from
  `RO.sprites.frameRatio`), `data-motion` / `data-ro-motion` for a still
  image, which the CSS moves in a few held poses (`ro-m-idle`, `ro-m-hop`,
  `ro-m-sleep`, `ro-pet-idle`). GIF, APNG and WebP are assumed to animate on
  their own unless the entry says `motion: true`. `skins/*` is the only
  `web_accessible_resources` entry; images there are gitignored.

CSS steps through a strip with `background-size: N00% 100%` and
`animation: ro-strip ... steps(N, jump-none)`, so the motion is a few held
poses. Where Pip appears: hopping along the progress bar at the fill's edge while a
scan runs (`.scout`), beside the panel's empty-state text (idle while reading,
asleep when there are no outliers), as the rank mark in the list's group
headers, and crowned in the free corner of each viral tile (`span.ro-pet`,
made by highlight.js, dropped in during the reveal). Under reduced motion every
strip holds its first frame.

### `src/content/panel.js`
- `RO.createPanel({ onScan(target), onStop(), onSettingsChange(patch), onLocate(code), onFocusReel(code | null), onReplay() }) -> { render(viewModel), reveal(timing?), setVisible(bool), isVisible(), destroy() }`
  - `onFocusReel` fires when an outlier row or strip tick is hovered or focused
    (and with `null` when it is left); main.js forwards it to `RO.highlight.setFocus`.
  - `onReplay` fires from the footer's `replay` control; main.js plays the reveal.
  - `reveal(timing)` is the panel's half of the reveal: the stats roll up from
    zero, the progress bar fills, the signal strip's ticks draw in left to right and the
    outlier rows lock on one by one, timed by `{ sweepStart, sweepMs }`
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
value over about 500 ms when they change. The progress bar shows reels scanned
toward the scan target (`34 / 60 [56.67%]`), live while scanning. The
distribution strip (one tick per reel on a faint grid, on a log axis
of multiples, 0.1x to at least 40x), is rebuilt only when the multiples or
thresholds change.

**Visual system** (shared by panel.js and content.css): a neon-noir scan
deck, drawn from scratch in CSS and inline SVG with locally installed fonts;
no third-party assets, no remote resources. Magenta means viral and cyan means
notable everywhere. The one character, Pip, is original to this extension
(see sprites.js).

| Token | Value | Use |
|---|---|---|
| void / deck | `#090A12` / `#10121E`, raised `#171B2D` | readout blocks and plates / panel body / rows, buttons |
| line | `#2A3154`, lit `#46528F` | hairline borders |
| text | `#C3CCEA` (strong `#F2F5FF`), muted `#7E88AD` | copy on the dark deck |
| cyan | `#35E6FF` | notable, primary button, progress, focus ring, target brackets |
| magenta | `#FF2E88` (lit digits `#FF5FA4`) | viral, the window mark, banner |
| violet | `#8A5CFF` | the "pinned" tag, a third debris colour |
| window edge | 1px, `cyan -> line -> magenta` at 160deg | the panel's border |
| cut corner | 10px (window), 9px (tags, primary button), 18px (banner) | `clip-path` polygons |

The window is clipped to two cut corners, so its 1px edge is its own gradient
background showing through 1px of padding, `::after` draws the edge along the
cuts and lays faint scanlines over it, and the glow is a `drop-shadow` on the
parent. Multiples are two layers of the same text: the lit number in front
(pale core, coloured `text-shadow` glow) and an offset ghost in the opposite
colour behind. On the grid they sit on a dark plate with one cut corner and a
lit bar down the left edge, so they read over any thumbnail; the banner sits
on the same kind of slab. Motion is mostly hard steps (`steps()`), so marks
lock on instead of bouncing. Type: `"DIN Condensed", "Avenir Next Condensed",
"Roboto Condensed", "Arial Narrow", Impact` at 700 for numbers, headings, the
primary button and the banner; `"SF Mono", ui-monospace, Menlo, Consolas` for
readouts; `"Avenir Next", "Segoe UI", "Helvetica Neue", Arial` at 11 to 13px
for the rest. Fonts are used only if installed locally.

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
