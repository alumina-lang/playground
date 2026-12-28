# Architecture and Design

## Execution lifecycle

1. The browser opens a WebSocket to **`web`** and sends the source code, build options, and requested action (`run`, `test`, `check`, `asm`, or `llvm-ir`).
2. **`web`** validates the request, queues for an available **`runner`**, and dials it. Runners sit behind a single headless DNS name; `web` probes the resolved addresses directly until one reports ready, and retries every 100 ms while all of them are busy. This avoids a central registry or stale queue state. While waiting, the browser receives its queue position.
3. **`runner`** writes `main.alu`, runs `aluminac --diagnostics json` inside the sandbox, and streams compiler output back. If the action executes code, the runner launches the compiled binary inside the sandbox attached to a PTY and relays terminal I/O.
4. Once execution finishes (or is canceled), the runner kills all remaining processes, wipes all scratch directories, and becomes ready for the next job. `web` signs the execution transcript so the browser can optionally include verified output when creating a share link.

For non-interactive scripts and tooling, `POST /api/run` runs the same pipeline and returns the full result in a single JSON response:

```sh
curl -s http://localhost:8080/api/run -H 'Content-Type: application/json' \
    -d '{"source": "fn main() { println!(\"Hello!\"); }"}'
```

## Key design decisions

**Server-side Linux execution instead of a browser VM.** Running programs inside a WebAssembly interpreter in the browser would simplify sandboxing, but Alumina is a systems language. Examples fork processes, invoke coreutils, read `/proc`, spawn threads, and open sockets; running natively on Linux lets all of those work as expected.

**One job per runner container.** Each runner handles a single job at a time (see [security.md](security.md)). Besides simplifying isolation and cleanup, capacity scales linearly with replica count.

**In-browser compiler frontend.** Editor features like diagnostics, hover types, and completion need millisecond latency without hitting the server on every keystroke. Because the `aluminac` frontend does not depend on LLVM, it compiles to roughly 400 kB of compressed WebAssembly (`analyzer.wasm`), with the standard library packed separately. The analyzer loads `std` once and snapshots its WebAssembly linear memory, so each re-analysis starts from a pre-parsed standard library and completes in 7 to 20 ms. The server-side compiler remains the source of truth when running code.

**No frontend framework.** The UI consists of CodeMirror, xterm.js, and plain TypeScript with minimal dependencies.

![Assembly listing side by side with Alumina source](images/assembly.jpg)

**Filtered assembly and LLVM IR listings.** The runner cleans up assembly and IR before sending it to the browser: stripping directives, demangling symbols, filtering out standard library functions, and recording the source line number for each output line. Users can toggle **Include standard library** in the listing toolbar to inspect the unfiltered output.

**Content-addressed shares.** Shared snippets are stored under a hash of their contents. Sharing the same snippet twice produces the same URL, objects are immutable and safely cacheable forever, and there is no mutation or deletion API requiring user accounts or tokens.

## Default limits

| Resource | Default | Environment variable(s) |
|---|---|---|
| Source size | 128 KiB | |
| Execution timeout | 30 s idle, 180 s total | `PLAYGROUND_RUN_SECONDS`, `PLAYGROUND_RUN_MAX_SECONDS` |
| CPU time | 10 s | `PLAYGROUND_RUN_CPU_SECONDS` |
| Memory (including tmpfs files) | 512 MiB (768 MiB for compiler) | `PLAYGROUND_RUN_MEMORY_MB`, `PLAYGROUND_COMPILE_MEMORY_MB` |
| Processes and threads | 64 | `PLAYGROUND_RUN_TASKS` |
| Output size | 1 MiB | `PLAYGROUND_RUN_OUTPUT_KB` |
| Runs per client IP | 60 / minute, 4 concurrent | `PLAYGROUND_RUNS_PER_MINUTE`, `PLAYGROUND_RUNS_PER_CLIENT` |
| Shares per client IP | 6 / minute | `PLAYGROUND_SHARES_PER_MINUTE` |
| Max queued runs | 64 | `PLAYGROUND_MAX_WAITING` |
