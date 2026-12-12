# Reel Outliers

A Chrome extension that shows which of an Instagram profile's reels went viral
by that profile's own standards.

![Reel Outliers on the mock harness profile after a scan: a viral reel edged in magenta with a lit 30.1x tag and a small crowned creature in its corner, the dark scan-deck panel showing typical views, the signal strip and the outlier list](docs/screenshot.png)

## What it is about

A reel with 500K views is ordinary on a big account and a breakout on a small
one. Raw view counts do not tell you which reels actually worked.

Reel Outliers reads the view counts on a profile's Reels tab, works out what a
typical reel gets there, and marks the reels that beat it by a wide margin. A
tag like `12.4x` means that reel got 12.4 times the profile's typical views.
Those are the reels worth studying: the hook, the topic, the format.

"Typical" is the **median**, not the plain average. One viral reel drags an
average up and hides the others; the median stays put.

## What you get

- **Typical and average views** for the reels it has scanned.
- **Marks on the grid.** Viral reels (10x typical or more) get a magenta edge
  and a lit tag. Notable reels (3x or more) get a cyan edge and tag.
- **A ranked list** of the outliers in the panel, with views, likes and
  comments.
- **A signal strip**: one tick per reel on a scale of multiples, so the pack
  sits around 1x and the outliers stand out to the right.
- **Copy and export.** Copy the outlier list as text, or export every scanned
  reel as CSV.

## Install

There is no build step and nothing to install with npm. The repo folder is the
extension.

1. Download or clone this repo.
2. Open `chrome://extensions` in Chrome and turn on **Developer mode** (top
   right).
3. Click **Load unpacked** and choose the repo folder.

After pulling new code, click the reload arrow on the extension's card and
refresh the Instagram tab.

## How to use it

1. Log in to Instagram in Chrome and open a profile's Reels tab:
   `https://www.instagram.com/<username>/reels/`.
2. The panel appears on the right and starts counting the reels already on the
   page. If you are on the profile's main page, it asks you to open the Reels
   tab.
3. Click **Scan latest 60**. The page scrolls by itself to load the latest 60
   reels, then returns to where you were and plays a short reveal over the
   outliers. Change the number in the box next to the button to scan more or
   fewer (12 to 600). **Stop** ends a scan early and keeps what it has.
4. Read the result:
   - On the grid, look for magenta and cyan edges with a multiple on them.
   - In the panel, the **Viral** and **Notable** lists rank the outliers.
     Hover a row to point at its tile, click it to jump there, or press
     **Open** to open the reel in a new tab.
5. Use **Copy list** or **Export CSV** to take the results with you.

Click the toolbar icon to show or hide the panel. The small button in the
panel's corner shrinks it to a chip.

It needs at least 5 reels before it flags anything. With fewer, it shows the
numbers and marks nothing.

### Panel reference

| | |
|---|---|
| Typical | Median views of the scanned reels. The baseline for every multiple. |
| Average | Mean views, for reference. |
| Top reel | The highest view count scanned. |
| Viral | Views at or above the *Viral at* setting x typical. Default 10x. |
| Notable | Views at or above the *Notable at* setting x typical. Default 3x; 0 turns it off. |
| pinned | The reel is pinned to the top of the profile, so it may be old. |
| Replay | Plays the reveal again (handy when screen-recording). |

### Settings

Open **Settings** at the bottom of the panel. Changes apply at once and are
remembered.

| | |
|---|---|
| Viral at | How many times typical counts as viral. 2 to 50. |
| Notable at | The lower tier. 0 to 20; 0 turns it off. |
| Dim other reels on the grid | Darkens everything that is not an outlier. |
| Show every reel's multiple | X-ray: a small plain number like `0.8x` on every other tile. |

## Privacy

Instagram already sends view counts to your browser to draw the Reels tab. The
extension reads those numbers from the page and from the responses the page
itself requests.

- It makes **no requests of its own** and sends nothing anywhere.
- It has no server, no account and no analytics.
- It stores only your settings, in Chrome's local extension storage.
- Its only permission is `storage`, and it only runs on `www.instagram.com`.

The `skins/` folder is the one thing the page is allowed to load from the
extension, so your own images can be shown (see below).

Scan is plain scrolling at a human pace. Scanning hundreds of reels across many
profiles in a row is still more scrolling than a person does, so keep scans
modest.

## If something looks wrong

- **No panel:** check you are on `www.instagram.com`, then click the toolbar
  icon. After installing or reloading the extension, refresh the tab.
- **No marks after a scan:** the profile may have no outliers at the current
  thresholds. Lower **Viral at** or **Notable at** in Settings, or turn on
  "Show every reel's multiple" to see every number.
- **Counts stopped appearing:** Instagram changes its markup often. The readers
  in `src/content/dom.js` and `src/lib/extract.js` are the two places to look.

## The look, and your own characters

The look is a neon-noir scan deck: a dark panel with cut corners, magenta for
viral, cyan for notable. It is drawn entirely in CSS and inline SVG with fonts
already on your machine, and uses no third-party assets.

Its creature, Pip, is the extension's own: a small play-button critter that
hops along the progress bar while a scan runs, wears a crown on each viral
reel, and dozes in the panel when a profile has no outliers.

Pip can be swapped for your own images, one per rank:

1. Put the image files in the `skins/` folder (GIF, PNG, WebP, APNG, SVG or
   JPEG).
2. Name them in `skins/skins.js`:
   `typical` hops along the progress bar and waits in the panel, `notable` marks
   the Notable group, `viral` sits on every viral reel and marks the Viral
   group. Set `faces` to the way your art looks (`'left'` or `'right'`).
3. Reload the extension at `chrome://extensions` and refresh the tab.

Every kind of image moves:

- An animated GIF, APNG or WebP plays as it is.
- A still PNG, SVG or JPEG is moved for you: it breathes when idle, hops along
  the bar, drops onto a viral reel, and dozes with a `z`.
- A sprite strip (equal frames side by side) is stepped through:
  `{ file: 'boss-strip.png', frames: 6, ms: 720 }`.
- A slot can take a different image per pose:
  `{ idle: 'stand.gif', hop: 'jump.gif', sleep: 'nap.png' }`.

`skins/skins.js` has the details. A slot left as `''` keeps Pip. Transparent,
roughly square art of 40 to 120 px looks best. Images in `skins/` are ignored
by git, so they stay on your machine.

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
it needs Chrome installed, or `CHROME_PATH` pointing at any Chromium browser.
See [tests/harness/README.md](tests/harness/README.md) and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

No dependencies, no bundler, no remote code.

This is a personal project and is not affiliated with Instagram or Meta.
