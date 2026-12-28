# Alumina Playground

Write, run and take apart [Alumina](https://github.com/alumina-lang/alumina) programs in a browser.

- **It runs programs for real**, on Linux, with a terminal, files, processes, threads, and sockets that reach nothing but the program itself. Interactive programs work, colors work, `top`-like things work.
- **The editor has the compiler in it.** The front end of `aluminac`, compiled to WebAssembly, runs in the browser: errors as you type, types on hover, completion with documentation, signatures, go to definition (also into the standard library), rename, inlay hints, quick fixes for missing `use`.
- **Assembly and LLVM IR**, only of what you have written, with matching colors for lines that belong together.
- **Links to programs**, with what they have printed, if you like. Anonymous, in S3 or anything like it.
- **It needs nothing special from a cluster.** No gVisor, no privileges, nothing to install on nodes, no trust in network policies. [How programs are kept in](docs/security.md) is the interesting part.

All that runs on the server is written in Alumina, and so is the part of the page that understands programs.

## Run it

```sh
docker compose up --build
```

and open <http://localhost:8080>. The first build compiles the compiler, a few minutes. Shared programs are gone when it stops; `docker compose -f compose.yaml -f compose.s3.yaml up` keeps them in an S3 server instead (which forgets them too, but in the way that production would not).

## Work on it

| | |
|---|---|
| **The page** (`web/`) | `docker build --target page-assets -o web/src/generated .` once, then `cd web && npm ci && npm run dev` with the rest running in Compose. `npm test` tests the analyzer the way the page uses it. |
| **The servers** (`src/`, `libraries/`) | `docker compose up --build` takes seconds after the first time. `scripts/dev.sh make BUILD=/build test` runs the unit tests in the toolchain container. |
| **The compiler** (`alumina/`) | `scripts/alumina.sh` gets the pinned commit (`scripts/versions.env`) with the patches as commits on top. Commit there, then `scripts/export-patches.sh` writes them back to `patches/`. |
| **Everything together** | `uv run tests/e2e.py`, against a playground that is running: [tests/](tests/README.md). |

## Put it somewhere

[`deploy/`](deploy/README.md) has everything for Kubernetes.

## What is where

```
src/bin/        web and runner, the two programs
src/web/        HTTP API, queueing for runners, limits, shares, the page
src/runner/     one run at a time: compiler, sandbox, terminal, supervisor, listings
src/analyzer/   what the page asks the compiler's front end, as WebAssembly
src/wire.alu    what web and runner say to each other
libraries/      Alumina libraries that are not specific to this:
  sandbox/        Landlock, seccomp (a filter compiler, and user notifications), limits
  http/           an HTTP/1.1 server with WebSocket
  s3/             a client for S3 (Signature Version 4)
  curl/           bindings for libcurl, as much as s3 needs
  digest/         SHA-1, SHA-256, HMAC, base64, hex
patches/        changes to Alumina, each one meant to be useful upstream: docs/upstream.md
web/            the page: TypeScript, CodeMirror, xterm.js, no framework
```

Why things are the way they are is in [docs/design.md](docs/design.md).
