#!/bin/sh
# Write what was committed in ./alumina, on top of the pinned commit, to patches/.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
. "$root/scripts/versions.env"
rm -f "$root"/patches/*.patch
git -C "$root/alumina" format-patch -q --zero-commit --full-index --no-signature -o "$root/patches" "$ALUMINA_COMMIT"
ls "$root/patches"
