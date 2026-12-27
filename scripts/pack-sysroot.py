"""Pack the standard library into a file for the page: pack-sysroot.py <sysroot> <output>

It has the path and the contents of each file, all of which end with a zero byte.
"""

import pathlib
import sys

root = pathlib.Path(sys.argv[1])
with open(sys.argv[2], "wb") as output:
    for path in sorted(root.rglob("*.alu")):
        output.write(str(path.relative_to(root)).encode() + b"\0" + path.read_bytes() + b"\0")
