#!/bin/sh
# Run a command in the toolchain container, with the sources in /src. What is built is kept in a
# volume, so only what has changed is built again:
#
#   scripts/dev.sh make BUILD=/build test
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
image=alumina-playground-toolchain
docker build -q --target toolchain -t "$image" "$root" >/dev/null
[ -e "$root/alumina/Makefile" ] || "$root/scripts/alumina.sh"
exec docker run --rm --init -v "$root:/src" -v alumina-playground-build:/build "$image" \
    sh -c '[ -e /build/alumina/release/aluminac ] || scripts/build-aluminac.sh /src/alumina /build/alumina
           exec "$@"' sh "$@"
