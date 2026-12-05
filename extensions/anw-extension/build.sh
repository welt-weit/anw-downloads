#!/usr/bin/env bash
# Package the extension into a load-unpacked-ready zip for distribution.
# Output: dist/anw-extension-v<version>.zip  (dist/ is gitignored)
set -euo pipefail

cd "$(dirname "$0")"

VERSION=$(python3 -c "import json; print(json.load(open('manifest.json'))['version'])")
NAME="anw-extension"
OUT="dist/${NAME}-v${VERSION}.zip"

# Only what the extension runs. A list, not exclusions: the tests, their node_modules and any
# local file stay out of the zip without anyone having to remember them.
FILES=(
  manifest.json
  background.js
  api.js
  connect-relay.js
  form-agent.js
  form-steps.js
  sidepanel.html
  sidepanel.css
  sidepanel.js
  icons/icon-16.png
  icons/icon-48.png
  icons/icon-128.png
)

for f in "${FILES[@]}"; do
  [[ -f "$f" ]] || { echo "Missing $f" >&2; exit 1; }
done
# Every script the manifest, the panel or the worker loads must be in the list.
for f in $(grep -ohE '[a-z-]+\.js' manifest.json sidepanel.html sidepanel.js background.js | sort -u); do
  [[ " ${FILES[*]} " == *" $f "* ]] || { echo "$f is loaded but not packaged" >&2; exit 1; }
done

STAGE="dist/${NAME}"
mkdir -p dist
[[ -e "$STAGE" ]] && { echo "$STAGE is in the way; remove it first" >&2; exit 1; }
rm -f "$OUT"
mkdir -p "$STAGE"
for f in "${FILES[@]}"; do
  mkdir -p "$STAGE/$(dirname "$f")"
  cp "$f" "$STAGE/$f"
done
# The zip unpacks into an `anw-extension/` folder, the one Chrome's "Load unpacked" is pointed at.
(cd dist && zip -qr "${NAME}-v${VERSION}.zip" "${NAME}")
rm -r "$STAGE"

echo "Built $OUT"
