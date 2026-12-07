#!/usr/bin/env bash
# Cut the London, Ontario map tiles and download the label fonts (DECISIONS 2026-12-07 "Map").
#
#   pnpm map:tiles                  # Protomaps daily build from yesterday (UTC)
#   BUILD=20261206 pnpm map:tiles   # a given daily build
#
# Writes (both git-ignored; the server serves them, see apps/server/src/api/map.ts):
#   data/map/london.pmtiles         vector tiles, OpenStreetMap data (ODbL), zoom 0-15
#   data/map/fonts/<stack>/<range>.pbf   Noto Sans glyphs (SIL OFL), Latin/Greek/Cyrillic only
#
# The pmtiles CLI is downloaded once into a cache outside the repo and checked by SHA-256.
# Only Range requests for the London area leave this machine; the planet file is never stored.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/data/map"
CACHE="${BUSTLE_MAP_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/bustle-map}"

# LTC service area plus a margin (west, south, east, north). Change MAP_BBOX in the app too
# (apps/mobile/src/map/area.ts) so the camera cannot leave the tiles.
BBOX="-81.45,42.85,-81.05,43.10"
MAXZOOM=15

PMTILES_VERSION="1.31.2"
PMTILES_SHA256="3ed7dbf4ec2e6dfe5e25b6f70d1ffc932729f93c86db353bf514dd71010a312f"
PMTILES_URL="https://github.com/protomaps/go-pmtiles/releases/download/v${PMTILES_VERSION}/go-pmtiles_${PMTILES_VERSION}_Linux_x86_64.tar.gz"

BUILD="${BUILD:-$(date -u -d yesterday +%Y%m%d)}"
SOURCE="https://build.protomaps.com/${BUILD}.pmtiles"

FONTS_BASE="https://protomaps.github.io/basemaps-assets/fonts"
FONT_STACKS=("Noto Sans Regular" "Noto Sans Medium")
# Glyph ranges 0-8447: Latin, Greek, Cyrillic and general punctuation. MapLibre skips a
# character whose range is missing, so a rare script shows a gap, not an error.
LAST_RANGE_START=8192

if [[ "$(uname -s)-$(uname -m)" != "Linux-x86_64" ]]; then
  echo "map:tiles: only Linux x86_64 is set up (got $(uname -s)-$(uname -m))" >&2
  exit 1
fi

mkdir -p "$CACHE" "$OUT"
BIN="$CACHE/pmtiles-$PMTILES_VERSION"
if [[ ! -x "$BIN" ]]; then
  echo "Downloading pmtiles $PMTILES_VERSION"
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  curl -fsSL -o "$tmp/pmtiles.tgz" "$PMTILES_URL"
  echo "$PMTILES_SHA256  $tmp/pmtiles.tgz" | sha256sum -c --quiet
  tar -xzf "$tmp/pmtiles.tgz" -C "$tmp" pmtiles
  install -m 755 "$tmp/pmtiles" "$BIN"
fi

echo "Extracting $BBOX (zoom 0-$MAXZOOM) from $SOURCE"
"$BIN" extract "$SOURCE" "$OUT/london.pmtiles.part" --bbox="$BBOX" --maxzoom="$MAXZOOM"
"$BIN" verify "$OUT/london.pmtiles.part"
mv "$OUT/london.pmtiles.part" "$OUT/london.pmtiles"

for stack in "${FONT_STACKS[@]}"; do
  dir="$OUT/fonts/$stack"
  mkdir -p "$dir"
  for ((start = 0; start <= LAST_RANGE_START; start += 256)); do
    range="$start-$((start + 255))"
    [[ -s "$dir/$range.pbf" ]] && continue
    curl -fsSL -o "$dir/$range.pbf" "$FONTS_BASE/${stack// /%20}/$range.pbf"
  done
done

echo "Build $BUILD"
ls -l "$OUT/london.pmtiles"
du -sh "$OUT/fonts"
