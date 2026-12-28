# Changes to Alumina

The playground is built from a pinned commit of [alumina-lang/alumina](https://github.com/alumina-lang/alumina) with six patches on top ([`patches/`](../patches)). Each one is meant to be useful without the playground, and can be taken or left on its own, except that 3 and 4 build on 1 and 2.

| | Why | Judgment |
|---|---|---|
| 1. **WebAssembly (`wasm32-wasip1`) as a target** | The analyzer runs in browsers. | The largest one. The compiler learns that pointers can have 32 bits, and the standard library gets bindings to wasi-libc, next to those of the other systems and in the same way. What WASI does not have (processes, sockets, threads, unwinding) is not there, rather than there and failing. No new API. |
| 2. **The front end as a module of its own** | The analyzer has no LLVM. | Moves code from `main.alu` to `frontend.alu`. The driver behaves as before. |
| 3. **`std::process::environ` on WASI** | `aluminac` reads variables. | Moves what is not specific to Unix out of `unix.alu`. |
| 4. **Answers for editors** | Completion, hover, definitions, references, signatures, rename. | `aluminac::analysis` has no idea of browsers or JSON. A language server would be a small program on top of it. Costs the compiler nothing if it is not used: a `Trace` that is null. |
| 5. **`-masm=intel`** | Most people would rather read that. | An option as GCC and Clang have it. |
| 6. **`json`: limits and strictness** | `[` 200000 times overflowed the stack of anything that parses JSON from strangers. The end-to-end tests found that by taking the server down. | Nesting is limited to 128, like in many other parsers. While there: `[1 2]` and `[,1]` were accepted, and duplicate keys leaked memory. |

The libraries in [`libraries/`](../libraries) could move to Alumina's own `libraries/` directory, next to `json`. None of them is in `std` on purpose: it is a small library that has the same things on every system, and those are neither. If one of them were to go there, it would be `digest`.
