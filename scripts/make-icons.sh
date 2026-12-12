#!/bin/sh
# Renders the toolbar / store icons from icons/icon.svg with rsvg-convert.
# The 16 px icon uses a simplified variant (below) so the wedge stays legible.
# Usage: sh scripts/make-icons.sh
set -eu
cd "$(dirname "$0")/.."

command -v rsvg-convert >/dev/null 2>&1 || { echo "rsvg-convert not found" >&2; exit 1; }

rsvg-convert -w 128 -h 128 icons/icon.svg -o icons/icon-128.png
rsvg-convert -w 48 -h 48 icons/icon.svg -o icons/icon-48.png

tmp="${TMPDIR:-/tmp}/ro-icon-16.$$.svg"
cat > "$tmp" <<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">
  <polygon points="3,0.5 15.5,0.5 15.5,13 13,15.5 0.5,15.5 0.5,3" fill="#10121E" stroke="#35E6FF" stroke-width="1"/>
  <polygon points="6.6,4.4 12.6,8.2 6.6,12" fill="#35E6FF" stroke="#35E6FF" stroke-width="1.6" stroke-linejoin="round"/>
  <polygon points="5.8,4 11.8,7.8 5.8,11.6" fill="#FF2E88" stroke="#FF2E88" stroke-width="1.6" stroke-linejoin="round"/>
</svg>
SVG
rsvg-convert -w 16 -h 16 "$tmp" -o icons/icon-16.png
rm -f "$tmp"

echo "icons written"
