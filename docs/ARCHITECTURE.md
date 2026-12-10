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
  Sets `data-ro-tier="viral|notable"` on the anchor and adds a
  `<span class="ro-badge">12.4x</span>`. Marks every tile it is given with `data-ro-tile` and sets `data-ro-dim` on
  `<html>` when `settings.dimOthers` and there is at least one outlier, so the dim
  rule only ever touches grid tiles. Removes its marks from tiles that are no longer outliers.
- `RO.highlight.clear()` removes everything it added.
- `RO.highlight.flash(code)` scrolls that tile into view and pulses it (no-op when the tile is not mounted).

### `src/content/panel.js`
- `RO.createPanel({ onScan(target), onStop(), onSettingsChange(patch), onLocate(code) }) -> { render(viewModel), setVisible(bool), isVisible(), destroy() }`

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

### `src/content/main.js`
Loads settings from `chrome.storage.local`, keeps a cache of every intercepted
`ReelRecord` by code, tracks which codes have appeared as tiles on the current
profile, re-analyses on DOM mutations (debounced), and resets when the SPA
navigates to another profile.

## Rules for the code

- Treat everything read from the page or from `postMessage` as untrusted: build
  DOM with `textContent` and `createElement`, never `innerHTML` with page data.
- No network requests of our own. The extension only reads what Instagram's own
  page already loaded.
- No dependencies, no build step, no remote code.
