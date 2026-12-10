# Harness: mock Instagram Reels tab

`npm run harness` (or `node tests/harness/server.js`, `PORT=9000` to change port), then open
<http://localhost:8787/natgeo/reels/>. Zero dependencies, binds to 127.0.0.1 only.

- `/<user>/reels/` reels grid (12 server-rendered + embedded JSON, 12 more per XHR to `/graphql/query` on scroll). `/<user>/`, `/<user>/tagged/` profile; `/<user>/reel/<code>/` single reel ("other").
- Query params: `?total=90` (reel count), `?viral=0` (no outliers), `?locale=de` (German counts and icon label, tests the tile fallback). Combine freely.
- `/api/debug/<user>` (same params) is ground truth: median, thresholds, every reel with exact views and `planted` tier.
- Any valid username works; data is deterministic per username. By default 3 viral (12-45x) and 5 notable (3.5-8x); one of the 2 pinned reels is viral.
- The extension is injected from `manifest.json` on every request (MAIN-world scripts top of `<head>`, CSS in `<head>`, idle scripts at the end of `<body>`), so just reload after editing. A shim fakes `chrome.storage.local` (localStorage) and `chrome.runtime.onMessage`.
- Toolbar icon: the "Toolbar icon" button bottom-left, or `__harness.togglePanel()` in the console. `__harness.clearStorage()` resets settings.
- Reel clicks show a toast instead of navigating. Anchors in `<nav>` and `<header>` (`NAVSKIP0001`, `HDRSKIP0001`) must not count as tiles.
