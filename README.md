# Alumina Playground

Write, run, and inspect [Alumina](https://github.com/alumina-lang/alumina) programs in your browser.

![Alumina Playground showing a program and its output](docs/images/output.jpg)

- **Real Linux execution:** Programs run natively on Linux with a full PTY terminal (supporting interactive input and ANSI colors), a writable scratch filesystem, processes, threads, and loopback-only sockets.
- **In-browser language intelligence:** The `aluminac` frontend is compiled to WebAssembly and runs directly in the browser, providing live diagnostics, hover types, autocompletion with docs, signature help, go-to-definition (including into `std`), rename, inlay type hints, and quick fixes for missing `use` imports.
- **Assembly and LLVM IR:** Inspect compiler output filtered to user code, with source-line color mapping between editor lines and generated instructions.
- **Shareable links:** Share programs (optionally including their verified output) via anonymous content-addressed links backed by S3-compatible storage.
- **Zero cluster prerequisites:** Runs in standard unprivileged Kubernetes pods with no gVisor, no privileged containers, no node setup, and no reliance on `NetworkPolicy`. See [docs/security.md](docs/security.md) for how the sandbox works.

Both backend services and the WebAssembly analyzer are written in Alumina.

## Running locally

```sh
docker compose up --build
```

Then open <http://localhost:8080>. The first build compiles `aluminac` and takes a few minutes.

By default, shares are stored in a temporary directory that is discarded when the container stops. To test with an S3-compatible backend (matching production), run:

```sh
docker compose -f compose.yaml -f compose.s3.yaml up
```

## Development

| Area | Workflow |
|---|---|
| **Frontend** (`web/`) | Run `docker build --target page-assets -o web/src/generated .` once, then `cd web && npm ci && npm run dev` alongside the Compose backend. Run `npm test` to test the WebAssembly analyzer. |
| **Backend** (`src/`, `libraries/`) | Rebuild with `docker compose up --build` (incremental rebuilds take a few seconds). Run Alumina unit tests in the toolchain container with `scripts/dev.sh make BUILD=/build test`. |
| **Compiler patches** (`alumina/`) | Run `scripts/alumina.sh` to check out the pinned commit from `scripts/versions.env` with any patches from `patches/` applied on top. Make commits there, then export them back with `scripts/export-patches.sh`. |
| **Updating Alumina** | Run `scripts/bump-alumina.sh` to advance to the latest `master` commit (or pass a specific commit) and drop already-merged patches, then verify with `scripts/dev.sh make BUILD=/build all test`. |
| **End-to-end tests** | Run `uv run tests/e2e.py` against a running playground instance. See [tests/README.md](tests/README.md). |

## Deployment

Kubernetes manifests live in [`deploy/`](deploy/README.md). Pre-built multi-arch (`amd64` and `arm64`) images are published as `ghcr.io/alumina-lang/playground-web` and `ghcr.io/alumina-lang/playground-runner`.

The previous TypeScript + nsjail implementation of the playground is preserved on the [`old`](https://github.com/alumina-lang/playground/tree/old) branch.

## Repository layout

```
src/bin/        Entry points for the `web` and `runner` binaries
src/web/        HTTP API, runner queue, rate limiting, share storage, static assets
src/runner/     Single-job execution: compiler invocation, sandbox, PTY, supervisor, asm/IR filtering
src/analyzer/   WebAssembly wrapper around the `aluminac` frontend
src/wire.alu    Wire protocol between `web` and `runner`
libraries/      Reusable Alumina libraries:
  sandbox/        Landlock, seccomp BPF filter compiler + user notifications, rlimits
  http/           HTTP/1.1 server with WebSocket support
  s3/             S3 client with AWS Signature Version 4
  curl/           Minimal libcurl bindings for `s3`
  digest/         SHA-1, SHA-256, HMAC, base64, hex
patches/        Unmerged patches against Alumina (see docs/upstream.md)
web/            Browser UI: TypeScript, CodeMirror, xterm.js, no framework
```

Architecture notes and limits are documented in [docs/design.md](docs/design.md).

## License

[MIT](LICENSE.md)
