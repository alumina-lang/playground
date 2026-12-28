# Security Model

The playground compiles and executes untrusted code from the public Internet inside standard unprivileged Kubernetes pods, without gVisor, VMs, privileged containers, or custom node configuration. This document explains the threat model, the defense layers, and the remaining trust boundaries.

## Security goals

1. **No external network access:** User code must not reach the Internet, the cluster, the host node, or the runner's own control port.
2. **No secret or cross-user disclosure:** User code must not read credentials or artifacts from other runs.
3. **No persistence across runs:** Nothing created by one run may survive into the next.
4. **No container escape:** User code must remain confined to its container.
5. **Bounded resource consumption:** A malicious job must not crash the playground or starve the host node.

`aluminac` itself is treated as untrusted during compilation: it parses arbitrary input, evaluates compile-time constants, and is a large native binary, so it runs in the same sandbox as user programs, with its own resource limits.

## Service separation

```
browser ──► web ──► runner (N replicas)
             │        compiles & runs one job at a time
             ▼        holds no secrets or persistent state
             S3
```

**`web`** handles browser traffic and holds the S3 credentials and transcript signing key. It treats user source code strictly as opaque text and never executes it.

**`runner`** runs as PID 1 in its own container and executes one job at a time. It has no credentials, no mounted service account token, and only two writable in-memory (`tmpfs`) volumes. Separating `web` and `runner` ensures that even a compromise of a runner yields no secrets. Running one job per container as PID 1 also makes cleanup straightforward and reliable: after each job, the runner sends `kill(-1, SIGKILL)` (reaping any orphaned processes as PID 1) and wipes all scratch directories. Concurrency is achieved by scaling runner replicas rather than multiplexing jobs inside one container.

## Sandbox layers

Before executing a compiler or user binary, the child process drops capabilities and applies irreversible restrictions that are inherited by all descendants. None of these require root privileges. See [`src/runner/policy.alu`](../src/runner/policy.alu) and [`src/runner/spawn.alu`](../src/runner/spawn.alu).

| Boundary | seccomp | Landlock | Container |
|---|---|---|---|
| Filesystem access | | ✔ | Read-only rootfs, non-root user |
| Network access | ✔ | ✔ (Linux 6.7+) | Kubernetes `NetworkPolicy` |
| Signaling the runner | ✔ | ✔ (Linux 6.12+) | Runner is PID 1 |
| Inspecting runner memory | ✔ | ✔ | `PR_SET_DUMPABLE = 0` |
| Namespaces & capabilities | ✔ | | Dropped / none granted |
| Cleanup between runs | ✔ | ✔ | All processes killed, scratch wiped |

**seccomp-bpf** enforces a strict syscall allowlist and denies everything else. Blocked syscalls include `ptrace`, `bpf`, `io_uring`, `userfaultfd`, `perf_event_open`, `keyctl`, `mount`, namespace creation syscalls, and priority-inheriting futexes. `ioctl`, `prctl`, and socket options are filtered down to a minimal safe subset. This profile is much tighter than default container runtime seccomp profiles and does not depend on the runtime configuring one.

**Landlock** restricts filesystem access to `/usr`, `/work`, `/tmp`, and specific files expected by standard libraries under `/etc`, `/dev`, and `/proc`. By default, the runner refuses to start on kernels without Landlock support (Linux 5.13+) unless `PLAYGROUND_WITHOUT_LANDLOCK=1` is set. Without Landlock, networking and syscalls remain restricted, though user code can read additional unprivileged container files such as `/proc`, `/sys`, and `/etc/resolv.conf`.

**Supervisor and resource limits.** Per-process `rlimit`s are paired with an out-of-process supervisor that polls every 5 ms to enforce aggregate limits across all processes in a job: total memory (including tmpfs usage), CPU time, process/thread count, output volume, and wall-clock/idle timeouts. Compilation is supervised the same way with separate limits: 20 s of wall-clock time, 15 s of CPU time, 768 MiB of memory, and 32 tasks.

## Loopback networking without network namespaces

Interactive client/server examples should work on `127.0.0.1`, while all outbound traffic must be blocked. Creating an isolated network namespace requires privileges or user namespaces that restricted pods often forbid, and `NetworkPolicy` cannot be trusted as the sole barrier because some clusters silently ignore it.

Instead, the sandbox allows socket creation while intercepting address-taking operations (`socket`, `connect`, `bind`, `listen`, and `sendto` with a destination address) via [seccomp user notifications](https://man7.org/linux/man-pages/man2/seccomp_unotify.2.html). For each intercepted call, the runner copies the address out of the tracee's memory, validates that it targets loopback (and not the runner's own port), and executes the syscall itself on a duplicated file descriptor using the copied address. It never uses `SECCOMP_USER_NOTIF_FLAG_CONTINUE`, avoiding the classic TOCTOU race where a sibling thread mutates the address buffer after validation. `sendmsg` (whose destination address cannot be safely filtered) is disallowed. Once connected or bound, data-plane syscalls (`read`, `write`, `accept`, `poll`) execute directly in the kernel at native speed. See [`src/runner/loopback.alu`](../src/runner/loopback.alu).

As a result, loopback connections work normally, while any non-loopback address fails with `ENETUNREACH` regardless of cluster network configuration.

## Web server hardening

- **Custom HTTP/WebSocket parser:** [`libraries/http`](../libraries/http) enforces strict bounds on headers, bodies, frame sizes, and concurrent connection threads.
- **Rate limiting:** Runs and share creations are rate-limited per client IP (grouped by `/64` for IPv6), with a cap on total queued requests. `PLAYGROUND_PROXIES` controls how many `X-Forwarded-For` hops are trusted.
- **Origin checks:** WebSocket upgrades require a matching `Origin` header so third-party websites cannot run jobs using a visitor's IP quota.
- **Signed execution transcripts:** Saved outputs are only accepted by `/api/shares` if accompanied by a valid HMAC signature produced by `web` when the job ran, preventing forged output in shared links.
- **Strict CSP:** The frontend serves a strict `Content-Security-Policy` with no inline scripts and no external origins. Compiler diagnostics and program output are always rendered as text, never raw HTML.
- **Anonymous shares:** Share IDs are derived from 70 bits of the SHA-256 hash of the document (unguessable without knowing the content), and no client identity is logged when creating shares.

## Residual risks and trust boundaries

- **Host Linux kernel:** A vulnerability in an allowed syscall could allow a container escape. Dedicated sandboxing runtimes like gVisor or microVMs reduce kernel attack surface further, though the runner's narrow syscall allowlist already blocks the major recent kernel exploit surfaces (`io_uring`, `nf_tables`, user namespaces, `bpf`, `keyctl`, `perf`). Keep node kernels patched.
- **CPU side channels:** No extra mitigations beyond standard kernel protections are applied against cross-container side channels. Runners hold no secrets themselves, but if co-located pods on the same nodes hold sensitive workloads, isolate runners onto dedicated nodes using `nodeSelector` and taints.
- **Userspace memory accounting:** Because unprivileged containers cannot create nested cgroups, per-job memory is enforced by polling every 5 ms rather than synchronously by the kernel. A program allocating aggressively can briefly spike to roughly twice the 512 MiB job limit before being killed. Set the container's Kubernetes memory limit higher than the job limit (1.5 GiB in [`deploy/`](../deploy)); if the container hits its cgroup limit, the kernel OOM killer terminates the user process or restarts the container cleanly.

Optional defense-in-depth layers that are recommended when available, though not relied upon: Kubernetes `NetworkPolicy`, pod user namespaces ([`deploy/components/user-namespaces`](../deploy/components/user-namespaces)), runtime seccomp profiles, and SELinux/AppArmor.

## Security testing

[`tests/sandbox`](../tests/sandbox) contains Alumina programs that attempt restricted syscalls, filesystem escapes, and outbound network connections. They are executed through the playground like normal user code; see [`tests/README.md`](../tests/README.md) for usage.
