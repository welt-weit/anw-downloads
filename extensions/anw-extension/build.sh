#!/usr/bin/env bash
# Package the extension into a load-unpacked-ready zip for distribution.
# Output: dist/anw-extension-v<version>.zip  (dist/ is gitignored)
#
# --store: the Chrome Web Store / Edge Add-ons upload, dist/anw-extension-v<version>-store.zip.
# Same code, but curation is left out, because a store item may have one purpose: the manifest
# loses the `contextMenus` and `notifications` permissions and the send-selection shortcut, and
# without `contextMenus` the code keeps curation off (api.js `curationBuilt`). Curators use the
# GitHub release.
set -euo pipefail

STORE=0
[[ "${1:-}" == "--store" ]] && STORE=1

cd "$(dirname "$0")"

VERSION=$(python3 -c "import json; print(json.load(open('manifest.json'))['version'])")
NAME="anw-extension"
SUFFIX=""
[[ $STORE == 1 ]] && SUFFIX="-store"
OUT="dist/${NAME}-v${VERSION}${SUFFIX}.zip"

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
if [[ $STORE == 1 ]]; then
  python3 - "$STAGE/manifest.json" <<'PY'
import json, sys
p = sys.argv[1]
m = json.load(open(p))
m["permissions"] = [x for x in m["permissions"] if x not in ("contextMenus", "notifications")]
m.pop("commands", None)
m["description"] = "Work on a funder's application form beside your proposal, step by step."
json.dump(m, open(p, "w"), indent=2)
PY
  for x in contextMenus notifications send-selection curation; do
    grep -q "$x" "$STAGE/manifest.json" && { echo "store manifest still has $x" >&2; exit 1; }
  done
fi
# The zip unpacks into an `anw-extension/` folder, the one Chrome's "Load unpacked" is pointed at.
(cd dist && zip -qr "${NAME}-v${VERSION}${SUFFIX}.zip" "${NAME}")
rm -r "$STAGE"

echo "Built $OUT"
