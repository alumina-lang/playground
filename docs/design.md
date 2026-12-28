# Design

## The life of a run

1. The page opens a WebSocket to **web** and sends the program and what to do with it (run, test, assembly, LLVM IR).
2. **web** checks it, waits in line for a free **runner**, and connects to it. The runners are behind one DNS name, and web asks all of its addresses. A runner that is busy says so and is not asked again for a moment, so there is no registry and no queue that could be out of date. The page is told its position in the line.
3. **runner** writes `main.alu`, starts `aluminac` in the sandbox with JSON diagnostics, and passes on what it says. If there is something to run, it starts that in the sandbox with a terminal, and passes on input and output.
4. When it is over, the runner kills and removes everything, and is free again. web signs what it has passed on, so the page can share it later.

There is `POST /api/run` too, for programs that would like to run programs: the same thing, but everything comes at once at the end.

```sh
curl -s http://localhost:8080/api/run -H 'Content-Type: application/json' \
    -d '{"source": "fn main() { println!(\"Hello!\"); }"}'
```

## Decisions

**Running on the server, not in the browser.** A WebAssembly interpreter in the page would have been the easy way to be safe. But Alumina is a systems language: its examples fork, run coreutils, read `/proc`, use threads and sockets. They should work.

**One run per container, many containers.** See [security.md](security.md). It also makes capacity easy to reason about: replicas × 1.

**The compiler in the browser as well.** Errors while typing need answers in milliseconds, and should not cost anything on the server. The front end does not need LLVM, so it fits: `analyzer.wasm` is about 400 kB compressed, with the standard library in a separate file. The library is loaded once and the state of the memory after that is kept, so each analysis starts from a compiler that knows all of `std` and has never seen a program. That takes 7 to 20 ms. The real compiler has the last word when a program is run.

**No framework, few dependencies.** The page is an editor (CodeMirror), a terminal (xterm.js), and some buttons.

![Assembly next to the program](images/assembly.jpg)

**Names in the listing.** Assembly and IR are cleaned up on the server, in the runner: only functions from the program, demangled, without directives, with the source line of each line. The rest is there with "Show the standard library's functions too".

**Shares are documents with their hash as their name.** Sharing the same thing twice gives the same link, objects never change, and any cache can keep them forever. There is nothing to update or delete, so there are no accounts and no tokens.

## Limits

| | | |
|---|---|---|
| Program | 128 KiB | |
| Time to run | 30 s without anything happening, 180 s altogether | `PLAYGROUND_RUN_SECONDS`, `PLAYGROUND_RUN_MAX_SECONDS` |
| Processor time | 10 s | `PLAYGROUND_RUN_CPU_SECONDS` |
| Memory, with files | 512 MiB (768 for the compiler) | `PLAYGROUND_RUN_MEMORY_MB`, `PLAYGROUND_COMPILE_MEMORY_MB` |
| Processes and threads | 64 | `PLAYGROUND_RUN_TASKS` |
| Output | 1 MiB | `PLAYGROUND_RUN_OUTPUT_KB` |
| Runs from one address | 60 a minute, 4 at once | `PLAYGROUND_RUNS_PER_MINUTE`, `PLAYGROUND_RUNS_PER_CLIENT` |
| Links from one address | 6 a minute | `PLAYGROUND_SHARES_PER_MINUTE` |
| Waiting for a runner | 64 | `PLAYGROUND_MAX_WAITING` |
