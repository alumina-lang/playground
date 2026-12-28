#!/bin/sh
# Download a file and verify its checksum.
#
#   scripts/fetch.sh <url> <sha256> <output>
set -eu
curl --proto '=https' --tlsv1.2 -fsSL --retry 3 -o "$3" "$1"
actual=$( (sha256sum "$3" 2>/dev/null || shasum -a 256 "$3") | cut -d' ' -f1)
if [ "$actual" != "$2" ]; then
    echo "$1: checksum mismatch: expected $2, got $actual" >&2
    rm -f "$3"
    exit 1
fi
