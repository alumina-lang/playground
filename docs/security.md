# How programs are kept in

The playground compiles and runs whatever anybody on the Internet sends it, in an ordinary pod: no gVisor, no virtual machines, no privileged containers, nothing to be set up on the nodes. This is how, what it relies on, and what is left.

## What must not happen

1. A program reaches anything over a network: not the Internet, not the cluster, not the node, not even the runner itself.
2. A program finds something worth having, such as a credential, or what others have run.
3. A program stays: something of it is there when the next one runs.
4. A program gets out of its container.
5. One program takes the whole playground down, or slows down the node.

The compiler counts as one of the programs. It reads what a stranger has written, evaluates constants, and is a large program itself, so it runs in the same sandbox as what it produces.

## The two halves

```
browser ──► web ──► runner (many of them)
             │        compiles and runs one program at a time
             ▼        has: nothing
             S3
```

**web** talks to browsers and has the credentials for the storage and the signing key. A program is only text to it.

**runner** is the first process of a container of its own, and does one thing at a time. It has no credentials, no service account, and no volumes other than two in memory. That is the most important decision here: whatever goes wrong in a runner, the most that can be had is that runner. It also makes cleaning up simple enough to be right: after each run, the runner kills every other process that there is (`kill(-1)`, and as the first process it is the parent of all orphans), and removes every file. Running more programs at the same time takes more replicas, not a cleverer runner.

## Layers

Before a program starts, its process gives up, in this order, what it could do. None of this takes privileges, and all of it is inherited and cannot be undone. The code is [`src/runner/policy.alu`](../src/runner/policy.alu) and [`src/runner/spawn.alu`](../src/runner/spawn.alu).

| | seccomp | Landlock | the container |
|---|---|---|---|
| other files | | ✔ | read-only, not root |
| the network | ✔ | ✔ Linux 6.7 | network policy |
| signals to the runner | ✔ | ✔ Linux 6.12 | it is PID 1 |
| the runner's memory | ✔ | ✔ | it is not dumpable |
| namespaces, capabilities | ✔ | | has none, gets none |
| what is left afterwards | ✔ | ✔ | all is killed and removed |

**seccomp** allows a list of system calls, and everything else fails: no `ptrace`, `bpf`, `io_uring`, `userfaultfd`, `perf_event_open`, `keyctl`, `mount`, no namespaces (which is where most ways out of containers begin), no priority-inheriting futexes, and only the harmless `ioctl`s, `prctl`s and socket options. This is much stricter than what container runtimes do by default, and does not rely on that being there.

**Landlock** has a list of files that can be opened: `/usr`, `/work`, `/tmp`, and single files that programs expect in `/etc`, `/dev` and `/proc`. A runner does not start on a kernel without it (Linux 5.13), unless it is told to. Without it, the network and everything else is still closed, but programs can read what an unprivileged user in the container can: more of `/proc`, `/sys`, `/etc/resolv.conf`. That says something about the node, and there is nothing secret in it.

**Resource limits** are for single processes. All processes of a run together are the business of the supervisor, which looks every 5 ms at how much memory and processor time they use, how many there are, how much they print, and how long it takes. The compiler has the same.

## The network, without network namespaces

Programs that have a server and a client in them are good examples, so they should work. And there must be no way out. The usual answer is a network namespace with nothing in it, but making one takes privileges, or user namespaces that a container usually may not make. Relying on `NetworkPolicy` is not good enough either: some clusters ignore it without saying so.

So a program can have a socket, but does not get to say what it is connected to. `socket`, `connect`, `bind`, `listen` and `sendto` with an address do not run: the kernel stops the program and hands the call to the runner ([seccomp user notification](https://man7.org/linux/man-pages/man2/seccomp_unotify.2.html)). The runner copies the address, looks at the copy, and carries out the call itself, with the copy, on its own duplicate of the socket, if it is an address of this machine. It never lets the kernel continue the original call, which is the well-known mistake with this mechanism, because another thread could change the address after the check. `sendmsg`, whose address no filter can see, is not there. Everything after that, `read`, `write`, `accept`, `poll`, is the kernel's, at full speed. See [`src/runner/loopback.alu`](../src/runner/loopback.alu).

What that means: `127.0.0.1` works, and everything else fails with "network is unreachable", whatever the cluster's network does. The runner's own port is refused as well.

## The web server

- It parses HTTP and WebSocket itself ([`libraries/http`](../libraries/http)), with limits for everything, and has one thread for each connection, of which there is a maximum.
- Runs and shares are limited for each address (for each /64 with IPv6), and how many may wait for a runner is limited too. `PLAYGROUND_PROXIES` says how many entries of `X-Forwarded-For` can be believed.
- WebSockets are only accepted from the page itself, so that other sites cannot use the visitors' addresses for running programs.
- What a program has printed can be shared with it, but only if the server has signed it when it was run. So nobody can share a program with a made-up output.
- The page has a strict `Content-Security-Policy`: no inline scripts, nothing from other sites. Everything that comes from programs or the compiler gets into the page as text, never as HTML.
- Shares are anonymous. Their ID is a hash of what is in them (70 bits of SHA-256), so it cannot be guessed without knowing the program, and nothing is logged about who has made them.

## What this relies on

- **The kernel.** A bug in the system calls that are left could be a way out. This is where gVisor or virtual machines are better: programs do not get to talk to the real kernel. With a list this short, most of the holes of the last years (io_uring, nf_tables, user namespaces, `bpf`, `keyctl`, `perf`) could not have been reached. Keep the nodes up to date.
- **The hardware.** Nothing is done about side channels between programs on the same processor, beyond what the kernel does. There is nothing to steal in a runner, but if other pods on the same nodes have secrets that somebody would do that for, give the runners nodes of their own (`nodeSelector`, taints).
- **Counting.** Memory is limited by a supervisor that looks at it, not by the kernel, as a container cannot have cgroups of its own. A program that allocates as fast as it can may get to about twice its limit of 512 MiB before it is stopped. So the container's own limit has to be higher than that (1.5 GiB in [`deploy/`](../deploy)). If that is reached, the kernel kills the program first, or else the whole container, which starts again.

Good to have, but nothing relies on it: network policies, user namespaces for pods ([`deploy/components/user-namespaces`](../deploy/components/user-namespaces)), the runtime's own seccomp profile, SELinux or AppArmor.

## Testing it

[`tests/sandbox`](../tests/sandbox) are Alumina programs that try to do what they should not be able to. They are run like any other program in the playground. [`tests/README.md`](../tests/README.md) says how.
