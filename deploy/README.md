# Kubernetes

```
base/                         everything that is needed
components/user-namespaces/   for Kubernetes 1.33 or later: recommended
example/                      what to copy and change
kind/                         to try it on this machine
```

It takes any cluster with Linux 5.13 or later on its nodes (6.7 is better: see [security.md](../docs/security.md)), on amd64 or arm64. The namespace enforces the `restricted` pod security standard.

## Steps

1. Choose the images. Each commit of `master` that passes the tests is published for amd64 and arm64, as `ghcr.io/alumina-lang/playground-web` and `ghcr.io/alumina-lang/playground-runner`. The tag is the whole ID of the commit, and `latest` is the newest one. Use the commit's: it says what is running, and both images have to be from the same one.

   Or build them yourself:

   ```sh
   docker buildx build --platform linux/amd64 --target web -t registry.example.com/playground-web:1 --push .
   docker buildx build --platform linux/amd64 --target runner -t registry.example.com/playground-runner:1 --push .
   ```

2. Copy `example/`, and change the tag of the images, the host in `ingress.yaml`, and `web.env`. Copy `secrets.env.example` to `secrets.env` and fill it in.
3. `kubectl apply -k` it.

## Storage

One bucket, private, and a user that may do this and nothing else:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject"], "Resource": "arn:aws:s3:::alumina-playground/*" },
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::alumina-playground" }
  ]
}
```

(`ListBucket` is not for listing anything. Without it, S3 says "forbidden" rather than "not found" for a link that does not exist.) Links are meant to work forever, so think twice before setting an expiration.

Links from the playground before this one (`/?code=…`) keep working if this gets the same bucket: the old ones are in `shared/`, the new ones in `shares/`.

Without `PLAYGROUND_S3_BUCKET`, sharing still works, with the whole program in the link.

## How many runners

A program that is not interactive takes a runner for about half a second, most of it for compiling. Somebody who plays a game takes one for up to three minutes. Four are plenty to begin with. An idle one takes a few MiB; the limit of 1.5 GiB of memory should really be there on the node for as many as you expect to be busy at the same time.

## What to look at

- The proxy in front has to allow WebSockets, and connections that are open for three minutes.
- `PLAYGROUND_PROXIES` has to be right: see `web.env`. If every visitor shares one limit, it is too small.
- All replicas of `web` need the same `PLAYGROUND_SECRET`. Without one, each makes up its own, and sharing an output fails whenever another replica is asked.
- `web` logs one line for each run: what was asked for, and how long it took. Nothing about who, and not the program.
