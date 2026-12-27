#!/bin/sh
# Run a command in the toolchain container, with the sources in /src and build output in the
# volume `alupg-build`: dev.sh make runner
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
[ -n "$(docker images -q alupg-toolchain)" ] || docker build --target toolchain -t alupg-toolchain "$root"
exec docker run --rm --init -v "$root:/src" -v alupg-build:/build -e BUILD=/build "$@"
