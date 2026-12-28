#!/bin/sh
# Run a command in the toolchain container, with the sources mounted at /src. Build artifacts are
# kept in a volume for incremental builds.
#
#   scripts/dev.sh make BUILD=/build test
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
image=alumina-playground-toolchain
docker build -q --target toolchain -t "$image" "$root" >/dev/null
[ -e "$root/alumina/Makefile" ] || "$root/scripts/alumina.sh"
exec docker run --rm --init -v "$root:/src" -v alumina-playground-build:/build "$image" \
    sh -c '# (Again if ./alumina is another commit, e.g. after scripts/bump-alumina.sh.)
           commit=$(git -c safe.directory="*" -C alumina rev-parse HEAD)
           if [ "$(cat /build/alumina/commit 2>/dev/null)" != "$commit" ]; then
               scripts/build-aluminac.sh /src/alumina /build/alumina && echo "$commit" > /build/alumina/commit
           fi
           exec "$@"' sh "$@"
