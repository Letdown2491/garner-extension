#!/bin/sh
# Copy Electuary's JavaScript library into the extension, and pack it all into dist/garner.zip.
# Build the library first, in Electuary's repository beside this one:
#
#   ../electuary/js/build.sh
#   ./build.sh
#
# Set ELECTUARY if Electuary is somewhere else.
set -eu
cd "$(dirname "$0")"
pkg="${ELECTUARY:-../electuary}/js/pkg"
[ -f "$pkg/electuary.js" ] || { echo "build Electuary's library first: ${ELECTUARY:-../electuary}/js/build.sh" >&2; exit 1; }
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
