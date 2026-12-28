# Kubernetes Deployment

```
base/                         Core Kubernetes manifests
components/user-namespaces/   Recommended overlay for Kubernetes 1.33+
example/                      Template overlay to copy and customize
kind/                         Local kind cluster overlay
```

Requires a Kubernetes cluster running Linux 5.13+ on nodes (`amd64` or `arm64`; Linux 6.7+ is recommended for full Landlock network support; see [docs/security.md](../docs/security.md)). The namespace enforces the `restricted` Pod Security Standard.

## Setup

1. **Select container images.** Every commit on `master` that passes CI publishes `amd64` and `arm64` images to `ghcr.io/alumina-lang/playground-web` and `ghcr.io/alumina-lang/playground-runner`, tagged with the full commit SHA as well as `latest`. Pinning a commit SHA is recommended so both `web` and `runner` stay on the exact same version.

   To build and push images yourself:

   ```sh
   docker buildx build --platform linux/amd64 --target web -t registry.example.com/playground-web:1 --push .
   docker buildx build --platform linux/amd64 --target runner -t registry.example.com/playground-runner:1 --push .
   ```

2. **Configure an overlay.** Copy `example/`, update the image tags in `kustomization.yaml`, set the hostname in `ingress.yaml`, and review `web.env`. Copy `secrets.env.example` to `secrets.env` and populate the credentials.
3. **Apply the manifests:**

   ```sh
   kubectl apply -k path/to/your-overlay
   ```

## Share storage (S3)

Create a private S3 bucket and an IAM user/role with the following minimal policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject"], "Resource": "arn:aws:s3:::alumina-playground/*" },
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::alumina-playground" }
  ]
}
```

`s3:ListBucket` is only needed so S3 returns `404 Not Found` instead of `403 Forbidden` for missing share IDs. Share links are intended to be permanent, so avoid setting lifecycle expiration rules on the bucket.

Legacy links from the previous playground (`/?code=...`) continue to work if you point to the same bucket: old shares are read from `shared/`, and new shares are stored under `shares/`.

If `PLAYGROUND_S3_BUCKET` is unset, sharing falls back to encoding the source code directly in the URL query string.

## Sizing runners

A typical non-interactive run holds a runner for roughly 0.5 seconds (mostly compilation), while an interactive program can hold one for up to 3 minutes. Four replicas are a good starting point. Idle runners use only a few MiB of RAM, but make sure your nodes have enough available memory to cover the 1.5 GiB container limit for the peak number of concurrently active runners.

## Operational notes

- **Reverse proxy / ingress:** Must support WebSockets and allow idle/active connections to stay open for at least 3 minutes.
- **`PLAYGROUND_PROXIES`:** Set this to the exact number of trusted reverse proxies in front of `web` (see `example/web.env`). If it is too low, all clients share one rate-limit bucket; if it is too high, clients can spoof `X-Forwarded-For`.
- **`PLAYGROUND_SECRET`:** All `web` replicas must share the same signing secret. If unset, each replica generates a random key on startup, causing output-bearing share requests to fail whenever they hit a different replica.
- **Logging:** `web` writes one log line per job containing only the action, optimization level, source size, outcome, and duration (no client IPs and no source code).
