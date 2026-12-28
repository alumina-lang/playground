#!/bin/sh
# Clone Alumina at the commit pinned in versions.env and apply the patches from patches/.
#
#   scripts/alumina.sh [directory]
#
# The default directory is ./alumina. If the directory already exists, it is not modified.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
. "$root/scripts/versions.env"
dir=${1:-$root/alumina}

if [ -e "$dir/Makefile" ]; then
    echo "$dir already exists (remove it to clone again)"
    exit 0
fi
git init -q "$dir"
cd "$dir"
git remote add origin "$ALUMINA_REPO"
git fetch -q --depth 1 origin "$ALUMINA_COMMIT"
git checkout -q -b playground FETCH_HEAD
for patch in "$root"/patches/*.patch; do
    [ -e "$patch" ] || continue
    git -c user.name=playground -c user.email=playground@localhost am -q --keep-non-patch --whitespace=nowarn "$patch"
done
echo "Alumina $(git log -1 --format=%h) in $dir"
