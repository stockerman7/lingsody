#!/usr/bin/env bash
# Packages clean Chrome Web Store ZIP(s) for Lingsody.
# Usage: bash scripts/package-cws.sh --target=unified|disney|netflix

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

TARGET="unified"
for arg in "$@"; do
  case "$arg" in
    --target=*)
      TARGET="${arg#--target=}"
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 1
      ;;
  esac
done

if [[ "$TARGET" != "unified" && "$TARGET" != "disney" && "$TARGET" != "netflix" ]]; then
  echo "Invalid --target=$TARGET (expected unified, disney, or netflix)" >&2
  exit 1
fi

VERSION="$(node -p "JSON.parse(require('fs').readFileSync('manifest.base.json','utf8')).version")"
mkdir -p "$ROOT_DIR/dist"

STAGE_DIR="$(mktemp -d /tmp/lingsody-pkg-XXXXXX)"
trap 'rm -rf "$STAGE_DIR"' EXIT

node "$ROOT_DIR/scripts/build-manifest.mjs" --target="$TARGET" --out="$STAGE_DIR/manifest.json"
cp -R "$ROOT_DIR/_locales" "$STAGE_DIR/_locales"
cp -R "$ROOT_DIR/icons" "$STAGE_DIR/icons"
cp -R "$ROOT_DIR/src" "$STAGE_DIR/src"

# Strip non-runtime or cross-platform files for single-target builds
rm -f "$STAGE_DIR/icons/icon.svg" "$STAGE_DIR/icons/lingsody_icon.png"
if [[ "$TARGET" == "disney" ]]; then
  rm -rf "$STAGE_DIR/src/platforms/netflix" "$STAGE_DIR/src/platforms/youtube"
elif [[ "$TARGET" == "netflix" ]]; then
  rm -rf "$STAGE_DIR/src/platforms/disney" "$STAGE_DIR/src/platforms/youtube"
fi

# Remove macOS junk if any
find "$STAGE_DIR" -name ".DS_Store" -delete

OUT_ZIP="$ROOT_DIR/dist/lingsody-${TARGET}-v${VERSION}.zip"
rm -f "$OUT_ZIP"

(
  cd "$STAGE_DIR"
  zip -rq "$OUT_ZIP" manifest.json _locales icons src
)

FILE_COUNT="$(unzip -l "$OUT_ZIP" | tail -n 1 | awk '{print $2}')"
ZIP_SIZE="$(ls -lh "$OUT_ZIP" | awk '{print $5}')"
echo "[package-cws] Created dist/lingsody-${TARGET}-v${VERSION}.zip (${ZIP_SIZE}, ${FILE_COUNT} files)"
