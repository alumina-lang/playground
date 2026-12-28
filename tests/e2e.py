# /// script
# requires-python = ">=3.11"
# dependencies = ["websockets==16.0", "boto3==1.42.20"]
# ///
"""End-to-end tests against a running playground.

    uv run tests/e2e.py [--url http://localhost:8080] [--jobs 2] [name...]

The rate limit of the server must be high enough for the tests (see compose.yaml).
"""

import argparse
import asyncio
import base64
import http.client
import json
import os
import socket
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

import boto3
import botocore.exceptions
import websockets

ROOT = Path(__file__).resolve().parent.parent
EXAMPLES = ROOT / "web" / "src" / "examples"

url = "http://localhost:8080"
tests = {}


def test(function):
    tests[function.__name__] = function
    return function


@dataclass
class Run:
    output: bytes = b""
    events: list = field(default_factory=list)

    def event(self, kind):
        return next((e for e in self.events if e["type"] == kind), None)

    @property
    def compiled(self):
        return self.event("compiled")

    @property
    def exited(self):
        return self.event("exited")


async def run(source, action="run", *, stdin=b"", kill_after=None, resize=None, **job):
    result = Run()
    job = {"source": source, "action": action, "rows": 24, "cols": 80} | job
    async with websockets.connect(url.replace("http", "ws", 1) + "/api/run", origin=url, max_size=None) as ws:
        await ws.send(json.dumps(job))
        if stdin:
            await ws.send(stdin)

        async def later():
            if resize:
                await asyncio.sleep(1)
                await ws.send(json.dumps({"type": "resize", "rows": resize[0], "cols": resize[1]}))
            if kill_after:
                await asyncio.sleep(kill_after)
                await ws.send('{"type":"kill"}')

        task = asyncio.create_task(later())
        async for message in ws:
            if isinstance(message, bytes):
                result.output += message
            else:
                result.events.append(json.loads(message))
        task.cancel()
    return result


def request(method, path, body=None, headers=None):
    """Send an HTTP request, which does not have to be valid at the application level."""
    connection = http.client.HTTPConnection(urlsplit(url).netloc, timeout=30)
    if body is not None and not isinstance(body, (bytes, str)):
        body = json.dumps(body)
    connection.request(method, path, body, {"Content-Type": "application/json"} | (headers or {}))
    response = connection.getresponse()
    return response.status, response.read()


def raw(data, wait=2.0):
    """Send raw bytes and return the response until the server closes the connection."""
    parts = urlsplit(url)
    with socket.create_connection((parts.hostname, parts.port or 80), timeout=wait) as s:
        received = b""
        try:
            s.sendall(data)
            while chunk := s.recv(65536):
                received += chunk
        except OSError:
            pass
    return received


def healthy():
    assert request("GET", "/healthz") == (200, b"ok"), "the server is not responding"


# -- Functionality --


@test
async def examples():
    async def one(path):
        name = path.stem
        source = path.read_text()
        if name == "vectorized":
            result = await run(source, "asm", opt="2", debug=False)
            assert result.compiled["code"] == 0, result.compiled["output"]
            listing = result.event("artifact")
            assert "sum_below:" in listing["text"] and "main::main:" in listing["text"], listing["text"][:500]
            assert len(listing["lines"]) == listing["text"].count("\n")
            return
        endless = name in ("donut", "life")
        result = await run(
            source, "test" if name == "tests" else "run",
            stdin=b"50\n\x04" if name == "guess" else b"", kill_after=1.5 if endless else None,
        )
        assert result.compiled["code"] == 0, (name, result.compiled["output"])
        assert result.compiled["output"] == "", (name, result.compiled["output"])
        expected = {"tests": 1, "memory": None, "donut": None, "life": None}.get(name, 0)
        assert result.exited["code"] == expected, (name, result.exited, result.output[-500:])
        assert result.output, name

    await asyncio.gather(*(one(path) for path in sorted(EXAMPLES.glob("*.alu"))))


@test
async def upstream_examples():
    async def one(path):
        if path.stem == "unit_tests":
            action = "test"
        else:
            action = "run"
        result = await run(path.read_text(), action, stdin=b"hello\n\x04")
        assert result.compiled["code"] == 0, (path.name, result.compiled["output"])
        assert result.exited["reason"] is None, (path.name, result.exited)

    paths = sorted((ROOT / "alumina" / "examples").glob("*.alu"))
    assert paths, "no examples found: run scripts/alumina.sh first"
    await asyncio.gather(*(one(path) for path in paths))


@test
async def coreutils():
    source = """
        use std::process::Command; use std::fs::Path;
        fn main() {
            let script = "uname -s; id -u; ls / | head -3; echo hi > /tmp/a; cat /tmp/a; date +%Y; seq 3 | sort -r; stty size; tree --version; python3 2>&1 | head -1; ps | wc -l";
            println!("{}", Command::new(Path::new("sh")).args(&["-c", script]).status().unwrap().success());
        }
    """
    output = (await run(source)).output.decode()
    for expected in ["Linux", "47631", "hi", "3\r\n2\r\n1", "24 80", "true"]:
        assert expected in output, (expected, output)


@test
async def terminal():
    source = """
        use std::thread::sleep; use std::time::Duration;
        fn size() { let s: libc::winsize; libc::ioctl(0, libc::TIOCGWINSZ, &s); println!("{}x{}", s.ws_row, s.ws_col); }
        fn main() { size(); sleep(Duration::from_millis(1500)); size(); }
    """
    result = await run(source, resize=(40, 100))
    assert result.output == b"24x80\r\n40x100\r\n", result.output


@test
async def input():
    source = "fn main() { let c: u8; while libc::read(0, &c as &mut void, 1) == 1 { if c == 'x' { libc::_exit(7); } } }"
    result = await run(source, stdin=b"abc\nx\n")
    assert result.exited["code"] == 7 and result.exited["seconds"] < 5, result.exited


@test
async def errors():
    result = await run("fn main() { nope(); }")
    assert result.compiled["code"] == 1 and not result.exited
    diagnostic = json.loads(result.compiled["output"].splitlines()[0])
    assert "nope" in diagnostic["message"], diagnostic
    result = await run("fn main() { let a = [1]; let i = 1usize; println!(\"{}\", a[i]); }")
    assert result.exited["signal"] == 6 and b"panic at main.alu:1:" in result.output, result


@test
async def listings():
    source = "fn main() { println!(\"{}\", f(2)); }\n#[export]\nfn f(x: i32) -> i32 { x * 3 }"
    for action in ("asm", "llvm-ir"):
        for opt in "0123s":
            result = await run(source, action, opt=opt, debug=False)
            artifact = result.event("artifact")
            assert not artifact["truncated"] and 3 in artifact["lines"], (action, opt, artifact["text"][:300])
        result = await run(source, action, library=True)
        assert len(result.event("artifact")["text"]) > 100_000


@test
async def shares():
    source = "fn main() { println!(\"héllo\\x1b[31m\"); }"
    # The signature covers the exact text of the events, so keep them unparsed.
    texts = {}
    async with websockets.connect(url.replace("http", "ws", 1) + "/api/run", origin=url) as ws:
        await ws.send(json.dumps({"source": source, "action": "run"}))
        output = b""
        async for message in ws:
            if isinstance(message, bytes):
                output += message
            else:
                texts[json.loads(message)["type"]] = message
    shared = {
        "compiled": texts["compiled"], "exited": texts["exited"],
        "output": base64.b64encode(output).decode(), "signature": json.loads(texts["done"])["signature"],
    }
    status, body = request("POST", "/api/shares", {"source": source, "action": "run", "result": shared})
    assert status == 201, (status, body)
    path = "/api/shares/" + json.loads(body)["id"]
    status, body = request("GET", path)
    document = json.loads(body)
    assert status == 200 and document["source"] == source
    assert base64.b64decode(document["result"]["output"]) == output

    # Sharing the same document again returns the same ID.
    status, body = request("POST", "/api/shares", {"source": source, "action": "run", "result": shared})
    assert path.endswith(json.loads(body)["id"])

    forged = shared | {"output": base64.b64encode(b"something else").decode()}
    status, body = request("POST", "/api/shares", {"source": source, "action": "run", "result": forged})
    assert status == 400, (status, body)
    status, body = request("POST", "/api/shares", {"source": source + " ", "action": "run", "result": shared})
    assert status == 400, (status, body)


@test
async def old_shares():
    """Shares from the previous version of the playground. Requires compose.s3.yaml."""
    key = "shared/0123456789abcdef"
    try:
        client = boto3.client(
            "s3", endpoint_url=arguments.s3, region_name="us-east-1",
            aws_access_key_id="development", aws_secret_access_key="development",
        )
        client.put_object(Bucket="playground", Key=key, Body=json.dumps({"code": "fn main() {}", "result": {"stdout": "x"}}))
    except botocore.exceptions.EndpointConnectionError:
        print("skipped: no S3 server")
        return
    status, body = request("GET", "/api/shares/0123456789abcdef")
    assert status == 200 and json.loads(body)["source"] == "fn main() {}" and b"result" not in body, body
    assert request("GET", "/api/shares/0123456789abcdee")[0] == 404


# -- Isolation and abuse --


@test
async def sandbox():
    for path in sorted((ROOT / "tests" / "sandbox").glob("*.alu")):
        result = await run(path.read_text())
        assert result.compiled["code"] == 0, result.compiled["output"]
        lines = result.output.decode(errors="replace").splitlines()
        assert lines and lines[-1] == "done", (path.name, lines[-5:], result.exited)
        failed = [line for line in lines if line.startswith("FAIL")]
        assert not failed, (path.name, failed)
        assert sum(line.startswith("ok") for line in lines) > 20


@test
async def nothing_is_left():
    leave = """
        use std::process::Command; use std::fs::Path;
        fn main() {
            let _ = Command::new(Path::new("sh")).args(&["-c",
                "echo secret > /tmp/left; mkdir -p /work/a/b; echo secret > /work/a/b/.left; chmod 000 /work/a/b; echo x > /dev/shm/left; (setsid sleep 100 &)"
            ]).status();
        }
    """
    look = """
        use std::process::Command; use std::fs::Path;
        fn main() {
            let _ = Command::new(Path::new("sh")).args(&["-c",
                "find /tmp /work /dev/shm -mindepth 1 2>/dev/null; ps -A -o comm="
            ]).status();
        }
    """
    # It is not known which runner handles a job, so repeat this to likely cover all of them.
    for _ in range(3):
        await run(leave)
        output = (await run(look)).output.decode()
        assert "left" not in output and "sleep" not in output and "/a" not in output, output


# Name: (source, acceptable termination reasons)
BOMBS = {
    "memory": ("use std::mem::slice; fn main(){ loop { let s = slice::alloc::<u8>(16<<20); libc::memset(&s[0] as &mut void, 1, s.len()); let _ = libc::write(-1, &s[0] as &void, 1); } }", ["memory"]),
    "memory, 16 threads": ("use std::mem::slice; use std::thread::spawn; fn main(){ for _ in 0..16 { let _ = spawn(|| { loop { let s = slice::alloc::<u8>(4<<20); libc::memset(&s[0] as &mut void, 1, s.len()); let _ = libc::write(-1, &s[0] as &void, 1); } }); } std::thread::sleep(std::time::Duration::from_secs(20)); }", ["memory"]),
    "forks": ("fn main(){ loop { libc::fork(); } }", ["cpu", "memory", None]),
    "forks with memory": ("use std::mem::slice; fn main(){ for _ in 0..6 { libc::fork(); } loop { let s = slice::alloc::<u8>(4<<20); libc::memset(&s[0] as &mut void, 1, s.len()); let _ = libc::write(-1, &s[0] as &void, 1); } }", ["memory"]),
    "forks that hide": ("fn main(){ loop { if libc::fork() > 0 { libc::_exit(0); } libc::setsid(); } }", [None, "cpu"]),
    "processor time": ("fn main(){ for i in 1..64 { libc::signal(i, libc::SIG_IGN); } loop {} }", ["cpu"]),
    "output": ("fn main(){ loop { println!(\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"); } }", ["output"]),
    "files": ("fn main(){ let b: [u8; 65536]; let i = 0; loop { let n = std::fmt::format!(\"/tmp/{}\\0\", i).unwrap(); i += 1; let f = libc::open(n[..].as_ptr() as &libc::c_char, 65, 420); if f < 0 { println!(\"full\"); break; } for _ in 0..100 { if libc::write(f, &b[0] as &void, 65536) <= 0 { println!(\"full\"); libc::_exit(0); } } libc::close(f); } }", ["memory", None]),
    "pipes": ("fn main(){ let f: [i32; 2]; for _ in 0..40 { libc::fork(); let b: [u8; 65536]; for _ in 0..100 { libc::pipe(&f[0]); libc::fcntl(f[1], 1031, 1048576); libc::fcntl(f[1], libc::F_SETFL, libc::O_NONBLOCK); for _ in 0..16 { libc::write(f[1], &b[0] as &void, 65536); } } } loop{} }", ["memory", "cpu", None]),
    "memory files": ("fn main(){ let b: [u8; 1048576]; loop { let fd = libc::syscall(libc::SYS_memfd_create, \"a\\0\".as_ptr(), 0) as i32; for _ in 0..60 { if libc::write(fd, &b[0] as &void, 1048576) <= 0 { libc::_exit(1); } } } }", ["memory", None]),
    "a constant": ("const fn f(n: i32) -> i32 { loop { n += 1; } n } const X: i32 = f(1); fn main() { println!(\"{}\", X); }", "compiler"),
    "types": ("struct A<T> { a: T, b: T } fn f<T>(n: T) { f::<A<T>>(A { a: n, b: n }); } fn main() { f(1); }", "compiler"),
    "nesting": ("fn main() { " + "(" * 60000 + "1" + ")" * 60000 + "; }", "anything"),
}


@test
async def bombs():
    async def one(name, source, reasons):
        started = time.monotonic()
        result = await run(source, opt="0", debug=False)
        took = time.monotonic() - started
        assert took < 60, (name, took)
        if reasons == "compiler":
            assert result.compiled["code"] != 0, (name, result.compiled)
        elif reasons == "anything":
            assert result.compiled, (name, result.events)
        else:
            assert result.compiled["code"] == 0, (name, result.compiled["output"][:500])
            assert result.exited["reason"] in reasons, (name, result.exited)

    # Run these sequentially, because they compete for the same resources.
    for name, (source, reasons) in BOMBS.items():
        await one(name, source, reasons)
    assert (await run("fn main() { println!(\"still here\"); }")).output == b"still here\r\n"


@test
async def bad_requests():
    status, _ = request("POST", "/api/run", {"source": "fn main() {}"}, {"Content-Type": "text/plain"})
    assert status == 415
    good = {"source": "fn main() {}"}
    bodies = [
        (b"", 400), (b"{", 400), (b"[]", 400), (b"null", 400), (b"1", 400), (b'"x"', 400), (b"\xff\xfe", 400),
        (b"[" * 200_000, 400), (b'{"a":' * 80_000, 400), (b'{"source":' + b"[" * 100_000, 400),
        (json.dumps(good | {"action": "nope"}).encode(), 400), (json.dumps(good | {"opt": "9"}).encode(), 400),
        (json.dumps(good | {"source": "x" * 200_000}).encode(), 400),
        (json.dumps(good | {"args": ["x"] * 1000}).encode(), 400), (json.dumps(good | {"args": [1]}).encode(), 400),
        (json.dumps({"source": 1, "action": [], "opt": {}, "args": {}, "debug": "x"}).encode(), 200),
        (json.dumps(good | {"rows": -1, "cols": 1e300, "stdin": 5}).encode(), 200),
    ]
    for path in ("/api/run", "/api/shares"):
        for body, expected in bodies:
            status, answer = request("POST", path, body)
            assert status in ((expected,) if expected == 400 else (200, 201)), (path, body[:60], status, answer[:200])
            healthy()
    for result in (1, [], {}, "x", {"output": "%%%"}, {"signature": None, "output": ""}, {"compiled": {}, "exited": 5}):
        status, _ = request("POST", "/api/shares", good | {"result": result})
        assert status == 400, (result, status)
    for path in ("/api/shares/", "/api/shares/x", "/api/shares/../../etc/passwd", "/api/shares/%2e%2e%2f", "/api/nope"):
        assert request("GET", path)[0] == 404, path
    healthy()


@test
async def bad_http():
    host = urlsplit(url).netloc.encode()
    for data in (
        b"\r\n\r\n", b"GET\r\n\r\n", b"GET / HTTP/1.1\r\n\r\n", b"\x00" * 10_000, b"GET " + b"/a" * 100_000,
        b"GET / HTTP/1.1\r\n" + b"X: y\r\n" * 10_000 + b"\r\n",
        b"POST /api/run HTTP/1.1\r\nHost: " + host + b"\r\nContent-Length: -5\r\n\r\n",
        b"POST /api/run HTTP/1.1\r\nHost: " + host + b"\r\nContent-Length: 99999999999999999999\r\n\r\n",
        b"POST /api/run HTTP/1.1\r\nHost: " + host + b"\r\nContent-Length: 5\r\nContent-Length: 6\r\n\r\nabcdef",
        b"POST /api/run HTTP/1.1\r\nHost: " + host + b"\r\nTransfer-Encoding: chunked\r\nContent-Length: 5\r\n\r\n0\r\n\r\n",
    ):
        answer = raw(data)
        assert answer == b"" or answer.startswith(b"HTTP/1.1 "), (data[:60], answer[:60])
        healthy()
    for path in ("/../../etc/passwd", "/..%2f..%2fetc/passwd", "//etc/passwd", "/assets/", "/\x7f"):
        answer = raw(b"GET " + path.encode() + b" HTTP/1.1\r\nHost: " + host + b"\r\nConnection: close\r\n\r\n")
        assert b"root:" not in answer and b" 200 " not in answer[:20], (path, answer[:200])


@test
async def bad_websockets():
    ws_url = url.replace("http", "ws", 1) + "/api/run"
    try:
        async with websockets.connect(ws_url, origin="https://evil.example"):
            raise AssertionError("cross-origin connection was accepted")
    except websockets.InvalidStatus as e:
        assert e.response.status_code == 403
    for messages in (
        ["nope"], ["[]"], ["1"], ["{" * 100_000], ["[" * 400_000], [b"\x00\x01"],
        ['{"source":"fn main() {}","action":"nope"}'], ["x" * 600_000],
        ['{"source":"fn main() {}"}', "nope", "[]", '{"type":5}', '{"type":"resize","rows":-5,"cols":1e99}', '{"type":"resize"}'],
    ):
        try:
            async with websockets.connect(ws_url, origin=url, max_size=None) as ws:
                for message in messages:
                    await ws.send(message)
                async with asyncio.timeout(20):
                    async for _ in ws:
                        pass
        except (websockets.ConnectionClosed, AttributeError):
            pass  # AttributeError: raised by asyncio if the server has already closed the connection
        healthy()
    # Disconnect repeatedly without a closing handshake.
    for _ in range(10):
        ws = await websockets.connect(ws_url, origin=url)
        await ws.send('{"source":"fn main() { loop {} }"}')
        await asyncio.sleep(0.1)
        ws.transport.abort()
    healthy()
    assert (await run("fn main() { println!(\"still here\"); }")).output == b"still here\r\n"


async def main():
    global url, arguments
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default=url)
    parser.add_argument("--jobs", type=int, default=2, help="number of concurrent runs")
    parser.add_argument("--s3", default="http://localhost:7070", help="S3 endpoint from compose.s3.yaml")
    parser.add_argument("names", nargs="*", metavar="name", help=", ".join(tests))
    arguments = parser.parse_args()
    url = arguments.url.rstrip("/")

    limit = asyncio.Semaphore(arguments.jobs)
    actual_run = globals()["run"]

    async def limited_run(*args, **kwargs):
        async with limit:
            return await actual_run(*args, **kwargs)

    globals()["run"] = limited_run

    failed = 0
    for name in arguments.names or tests:
        started = time.monotonic()
        try:
            await tests[name]()
            print(f"ok    {name} ({time.monotonic() - started:.1f} s)", flush=True)
        except Exception as e:
            failed += 1
            print(f"FAIL  {name} ({time.monotonic() - started:.1f} s): {type(e).__name__}: {str(e)[:2000]}", flush=True)
            if os.environ.get("TRACE"):
                raise
    sys.exit(1 if failed else 0)


asyncio.run(main())
