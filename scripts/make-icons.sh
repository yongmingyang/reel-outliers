#!/bin/sh
# Renders the toolbar / store icons from icons/icon.svg with rsvg-convert.
# The 16 px icon uses a simplified variant (below) so the star stays legible.
# Usage: sh scripts/make-icons.sh
set -eu
cd "$(dirname "$0")/.."

command -v rsvg-convert >/dev/null 2>&1 || { echo "rsvg-convert not found" >&2; exit 1; }

rsvg-convert -w 128 -h 128 icons/icon.svg -o icons/icon-128.png
rsvg-convert -w 48 -h 48 icons/icon.svg -o icons/icon-48.png

tmp="${TMPDIR:-/tmp}/ro-icon-16.$$.svg"
cat > "$tmp" <<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">
  <defs>
    <linearGradient id="win" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#8CC2F7"/>
      <stop offset="0.5" stop-color="#5A93DD"/>
      <stop offset="1" stop-color="#2F62B0"/>
    </linearGradient>
  </defs>
  <rect x="0.5" y="0.5" width="15" height="15" rx="3.5" fill="url(#win)" stroke="#17294D"/>
  <polygon points="8.00,1.80 9.70,6.05 14.28,6.36 10.76,9.30 11.88,13.74 8.00,11.30 4.12,13.74 5.24,9.30 1.72,6.36 6.30,6.05" fill="#FFD23C" stroke="#17294D" stroke-width="1" stroke-linejoin="round"/>
</svg>
SVG
rsvg-convert -w 16 -h 16 "$tmp" -o icons/icon-16.png
rm -f "$tmp"

echo "icons written"
