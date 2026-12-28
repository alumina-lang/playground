# Upstream Changes to Alumina

The playground builds against a pinned commit of [alumina-lang/alumina](https://github.com/alumina-lang/alumina) plus any unmerged patches in [`patches/`](../patches). Currently there are no pending patches; all required changes have been merged upstream:

| Pull request | Purpose |
|---|---|
| [#153](https://github.com/alumina-lang/alumina/pull/153) `libc`: update bindings and packed structs | Fixed the binding generator used to produce WASI bindings. |
| [#154](https://github.com/alumina-lang/alumina/pull/154) `aluminac`: WebAssembly target support | Needed to compile the analyzer for the browser. |
| [#155](https://github.com/alumina-lang/alumina/pull/155) `std`: WebAssembly/WASI support | Needed because the analyzer depends on `std`. |
| [#156](https://github.com/alumina-lang/alumina/pull/156) `aluminac`: editor language services | Added completion, hover, go-to-definition, references, signature help, and rename, with the frontend decoupled from LLVM. |
| [#157](https://github.com/alumina-lang/alumina/pull/157) `aluminac`: `-masm=intel` | Intel syntax for assembly listings. |
| [#158](https://github.com/alumina-lang/alumina/pull/158) `json`: nesting depth limit and strict comma parsing | Prevented stack overflows on deeply nested untrusted JSON input (discovered by the end-to-end tests). |

## Developing a patch against Alumina

Commit your changes in `./alumina`, then run `scripts/export-patches.sh` to write them to `patches/` so the playground builds with them. Open an upstream pull request with the same changes. Once merged, the next `scripts/bump-alumina.sh` run will automatically drop the patch.

## Updating the pinned Alumina commit

```sh
scripts/bump-alumina.sh          # update to latest master, or pass a specific revision
scripts/dev.sh make BUILD=/build all test
```

`bump-alumina.sh` updates `ALUMINA_COMMIT` in [`scripts/versions.env`](../scripts/versions.env), removes patches that have been merged upstream (including squashed PRs), and rebases any remaining patches. It walks `master` commit by commit so merged patches are detected cleanly; if a patch fails to apply, it reports the conflicting commit and leaves the repository untouched.

If a PR was modified during code review before merging, its local patch will no longer match cleanly. Delete the obsolete patch file and `./alumina`, then re-run `bump-alumina.sh`.

Note that `aluminac` is built using a prebuilt bootstrap compiler (`ALUMINAC_BOOTSTRAP`). Whenever `master` requires a newer bootstrap release, update its version and checksums in the [`Dockerfile`](../Dockerfile).

## Reusable libraries

The modules under [`libraries/`](../libraries) could eventually move into Alumina's own `libraries/` directory alongside `json`. They are intentionally kept outside `std`, which stays small and portable across targets (with `digest` being the closest candidate if any were ever moved to `std`).
