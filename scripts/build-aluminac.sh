#!/bin/sh
# Build aluminac from source using the released bootstrap compiler. Does not require Rust.
#
#   scripts/build-aluminac.sh <alumina sources> <build directory>
set -eu
src=$1
out=$2
mkdir -p "$out/release"
[ -e "$out/release/aluminac-stage1" ] || ln -s /opt/aluminac-bootstrap/bin/aluminac "$out/release/aluminac-stage1"
make -C "$src" -o "$out/release/aluminac-stage1" RELEASE=1 BUILD_ROOT="$out" \
    TREE_SITTER_LIBS=/usr/local/lib/libtree-sitter.a "$out/release/aluminac"
