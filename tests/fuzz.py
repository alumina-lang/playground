"""Send malformed HTTP requests and WebSocket frames, and check that the server keeps responding.

    docker run --rm --network alumina-playground_outside -v ./tests:/tests:ro python:3-alpine \\
        python3 /tests/fuzz.py --url http://web:8080 [--seconds 40] [--seed 1]

Run this inside the Compose network, because Docker Desktop's port forwarding fails under this load.
"""

import argparse
import json
import random
import socket
import struct
import threading
import time
from urllib.parse import urlsplit

parser = argparse.ArgumentParser()
parser.add_argument("--url", default="http://localhost:8080")
parser.add_argument("--seconds", type=float, default=40)
parser.add_argument("--seed", type=int, default=1)
arguments = parser.parse_args()
parts = urlsplit(arguments.url)
address = (parts.hostname, parts.port or 80)
host = parts.netloc.encode()

UPGRADE = (
    b"GET /api/run HTTP/1.1\r\nHost: " + host + b"\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
    b"Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
)
JOB = json.dumps({"source": "fn main() { x }", "action": "check"}).encode()
REQUESTS = [
    UPGRADE,
    b"GET / HTTP/1.1\r\nHost: " + host + b"\r\nAccept-Encoding: br, gzip\r\nIf-None-Match: \"x\"\r\n\r\n",
    b"HEAD /assets/x.js HTTP/1.1\r\nHost: x\r\nX-Forwarded-For: 1.2.3.4, ::1\r\n\r\n",
    b"GET /api/shares/abcdefghijkm HTTP/1.1\r\nHost: x\r\n\r\n",
    b"POST /api/shares HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: %d\r\n\r\n%s" % (len(JOB), JOB),
    b"POST /api/shares HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n%x\r\n%s\r\n0\r\n\r\n" % (len(JOB), JOB),
]
PIECES = [b"\r\n", b"\r", b"\n", b"\0", b":", b" ", b"%", b"%zz", b"..", b"-1", b"99999999999999999999", b"\xff\xfe", b"{", b"[" * 500, b"\"", b"\\u", b"\\ud800", b";", b","]


def mutate(rng, data):
    data = bytearray(data)
    for _ in range(rng.choice((0, 1, 1, 2, 4, 16))):
        at = rng.randrange(len(data) + 1)
        kind = rng.randrange(4)
        if kind == 0:
            data[at:at + rng.randrange(1, 9)] = b""
        elif kind == 1:
            data[at:at] = rng.choice(PIECES)
        elif kind == 2 and at < len(data):
            data[at] = rng.randrange(256)
        else:
            end = min(len(data), at + rng.randrange(1, 40))
            data[at:at] = data[at:end]
    return bytes(data)


def frame(rng, payload):
    """Create a WebSocket frame, which is malformed in some cases."""
    first = rng.choice((0x81, 0x81, 0x82, 0x01, 0x00, 0x80, 0x88, 0x89, 0x8A, rng.randrange(256)))
    length = len(payload)
    claimed = rng.choice((length, length, length, 0, length + 1, 2**16, 2**31, 2**63 - 1, 2**64 - 1))
    is_masked = 0 if rng.random() < 0.1 else 0x80
    form = 7 if claimed < 126 else 16 if claimed < 65536 else 64
    form = rng.choice((form, form, form, 16, 64))
    if form == 7 and claimed < 126:
        head = bytes((first, is_masked | claimed))
    elif form == 16:
        head = bytes((first, is_masked | 126)) + struct.pack(">H", claimed & 0xFFFF)
    else:
        head = bytes((first, is_masked | 127)) + struct.pack(">Q", claimed)
    key = rng.randbytes(4)
    return head + (key + bytes(b ^ key[i % 4] for i, b in enumerate(payload)) if is_masked else payload)


count = 0
stop = threading.Event()


def work(seed):
    global count
    rng = random.Random(seed)
    while not stop.is_set():
        try:
            with socket.create_connection(address, timeout=0.3) as s:
                if rng.random() < 0.6:
                    s.sendall(mutate(rng, rng.choice(REQUESTS)))
                else:
                    s.sendall(UPGRADE)
                    for _ in range(rng.randrange(1, 6)):
                        payload = rng.choice((JOB, b"", b"\x03\xe8", rng.randbytes(rng.randrange(300)), b'{"type":"kill"}', b'{"type":"resize"}'))
                        s.sendall(frame(rng, mutate(rng, payload)))
                if rng.random() < 0.5:
                    s.recv(65536)
        except (TimeoutError, ConnectionResetError, BrokenPipeError):
            pass
        count += 1


threads = [threading.Thread(target=work, args=(arguments.seed * 1000 + i,)) for i in range(12)]
for thread in threads:
    thread.start()
ok = True
until = time.monotonic() + arguments.seconds
while ok and time.monotonic() < until:
    time.sleep(1)
    try:
        with socket.create_connection(address, timeout=5) as s:
            s.sendall(b"GET /healthz HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
            answer = s.recv(100)
            ok = answer.startswith(b"HTTP/1.1 200")
            if not ok:
                print("unexpected response:", answer)
    except OSError as e:
        print(e)
        ok = False
stop.set()
for thread in threads:
    thread.join()
print(f"{'ok  ' if ok else 'FAIL'} {count} connections")
raise SystemExit(not ok)
