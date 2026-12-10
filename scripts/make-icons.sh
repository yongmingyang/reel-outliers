#!/bin/sh
# Renders the toolbar / store icons from icons/icon.svg with rsvg-convert.
# The 16 px icon uses a pixel-aligned variant (below) so the ticks stay crisp.
# Usage: sh scripts/make-icons.sh
set -eu
cd "$(dirname "$0")/.."

command -v rsvg-convert >/dev/null 2>&1 || { echo "rsvg-convert not found" >&2; exit 1; }

rsvg-convert -w 128 -h 128 icons/icon.svg -o icons/icon-128.png
rsvg-convert -w 48 -h 48 icons/icon.svg -o icons/icon-48.png

tmp="${TMPDIR:-/tmp}/ro-icon-16.$$.svg"
cat > "$tmp" <<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" shape-rendering="crispEdges">
  <rect x="0" y="0" width="16" height="16" fill="#16150F"/>
  <rect x="2" y="10" width="1" height="4" fill="#736E62"/>
  <rect x="4" y="8" width="1" height="6" fill="#F2EDE4"/>
  <rect x="6" y="9" width="1" height="5" fill="#F2EDE4"/>
  <rect x="8" y="10" width="1" height="4" fill="#736E62"/>
  <rect x="11" y="2" width="3" height="12" fill="#9EFF00"/>
</svg>
SVG
rsvg-convert -w 16 -h 16 "$tmp" -o icons/icon-16.png
rm -f "$tmp"

echo "icons written"
