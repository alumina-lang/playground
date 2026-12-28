"""Pack the standard library into a single file for the analyzer.

    pack-sysroot.py <sysroot> <output>

The output contains the path and the contents of each file, each terminated by a zero byte.
"""

import pathlib
import sys

root = pathlib.Path(sys.argv[1])
with open(sys.argv[2], "wb") as output:
    for path in sorted(root.rglob("*.alu")):
        output.write(str(path.relative_to(root)).encode() + b"\0" + path.read_bytes() + b"\0")
