#!/bin/sh
# Copy Electuary's JavaScript library into the extension, and pack it all into dist/garner.zip.
# The library is the release on npm, unchanged, so store reviewers can compare it with that:
#
#   npm ci
#   ./build.sh
#
# To try a build of Electuary from source instead, set ELECTUARY to its repository after running
# its js/build.sh. Don't submit that to a store.
set -eu
cd "$(dirname "$0")"
if [ -n "${ELECTUARY:-}" ]; then
    pkg="$ELECTUARY/js/pkg"
    [ -f "$pkg/electuary.js" ] || { echo "build Electuary's library first: $ELECTUARY/js/build.sh" >&2; exit 1; }
else
    pkg=node_modules/electuary/pkg
    [ -f "$pkg/electuary.js" ] || { echo "install Electuary's library first: npm ci" >&2; exit 1; }
fi
rm -rf extension/pkg
mkdir extension/pkg
cp -r "$pkg/electuary.js" "$pkg/electuary_bg.wasm" "$pkg/snippets" extension/pkg/

# The zip is rewritten in place rather than replaced, since a browser installed as a Flatpak
# keeps hold of the file it was given, and Reload would otherwise find nothing there.
mkdir -p dist
python3 - <<'PY'
import os, zipfile
os.chdir("extension")
with zipfile.ZipFile("../dist/garner.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk("."):
        for f in sorted(files):
            z.write(os.path.join(root, f)[2:])
PY
echo "made dist/garner.zip"
