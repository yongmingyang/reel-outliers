# Reel Outliers

A Chrome extension for studying what works on Instagram. Open any profile's
Reels tab and it works out what a typical reel gets, then highlights the ones
that clearly broke out.

![Reel Outliers on the mock harness profile after a scan: a viral reel in a gold frame with a pink 30.1x damage number, the game-window panel showing typical views, the minimap and the outlier list](docs/screenshot.png)

The look is a homage to classic 2D MMO interfaces, drawn entirely in CSS and
inline SVG with system fonts; it uses no third-party assets.

- **Typical and average views** for the reels it has scanned (median and mean).
- **Viral reels marked on the grid** with a gold item frame and a critical-hit
  damage number like `12.4x`, meaning 12.4 times that profile's typical reel.
  The default bar is 10x; a quieter "notable" tier starts at 3x and gets a
  sky-blue frame and a yellow-orange number.
- **A minimap**: one tick per reel on a log scale of multiples, so the pack
  sits around 1x and the outliers (gold stars, blue ticks) stand out far to
  the right.
- **A ranked list** of the outliers in a small game-window panel: hover a row
  to target its tile, click to jump to it, open it in a new tab, copy the
  list, or export everything as CSV.
- **Scan** auto-scrolls to load the latest N reels (60 by default), with an
  EXP bar for progress, then puts you back where you were and plays the
  reveal: a ripple of hits across the grid, a crit with sparkles and a pillar
  of light on each viral reel, and a banner such as `2 VIRAL REELS!`.
  **Replay** in the panel plays it again.
- **X-ray** (optional): a small plain number with the multiple on every other
  reel, not only the outliers.

It measures against the **median**, not the plain average, because one viral
reel drags an average up and hides the others.

## Install (unpacked)

There is no build step. The repo folder is the extension.

1. Clone this repo.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the repo folder.
4. Open `https://www.instagram.com/<username>/reels/`.

Click the toolbar icon to show or hide the panel. After pulling new code, hit
the reload arrow on the extension's card and refresh the Instagram tab.

## Using it

| | |
|---|---|
| Typical | Median views of the scanned reels. The baseline for every multiple. |
| Average | Mean views, for reference. |
| Viral | Views at or above *viral multiple* x typical. Default 10x. |
| Notable | Views at or above *notable multiple* x typical. Default 3x, 0 turns it off. |
| Scan latest N | Scrolls the Reels tab for you until N reels are loaded. |
| Dim other reels | Darkens everything that is not an outlier. |
| Show every reel's multiple | X-ray: a small plain number like `0.8x` on every other tile. |
| Replay | Plays the reveal again (handy when screen-recording). |

It needs at least 5 reels before it flags anything. Thresholds and the scan
size are in the panel's settings and are remembered.

## How it works, and what it does not do

Instagram already sends view counts to your browser to draw the Reels tab. The
extension reads those numbers from the page and from the responses the page
itself requests. It makes **no requests of its own**, sends nothing anywhere,
has no server, and stores only your settings (in `chrome.storage.local`).

The only permission is `storage`, and it only runs on `www.instagram.com`.

Scan is plain scrolling at a human pace. Scanning hundreds of reels across many
profiles in a row is still more scrolling than a person does, so keep scans
modest.

Instagram changes its markup often. If counts stop appearing, the readers in
`src/content/dom.js` and `src/lib/extract.js` are the two places to look.

## Development

```sh
npm test          # unit tests for the pure logic (Node's built-in runner, no install)
npm run e2e       # runs the real scripts against the mock page in headless Chrome
npm run harness   # mock Instagram Reels tab at http://localhost:8787/natgeo/reels/
FRAMES_DIR=/tmp/frames npm run frames   # PNG burst of the reveal plus every panel state
```

The harness serves a fake profile with planted outliers and loads the real
extension scripts in manifest order, so the whole pipeline can be exercised
without touching Instagram. `npm run e2e` drives that page (scan, flagging,
settings, edge cases) and compares the result with the harness's ground truth;
it needs Chrome installed, or `CHROME_PATH` pointing at any Chromium browser. See [tests/harness/README.md](tests/harness/README.md)
and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

No dependencies, no bundler, no remote code.
