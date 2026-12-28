#!/bin/sh
# Get Alumina at the commit that is pinned in versions.env, with the changes in patches/, into a
# directory (`alumina` by default). One that is there already is left alone.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
. "$root/scripts/versions.env"
dir=${1:-$root/alumina}

if [ -e "$dir/Makefile" ]; then
    echo "$dir is there already (remove it to get it again)"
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
