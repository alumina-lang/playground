# Tests

- **Unit tests:** Run Alumina unit tests with `docker build --target test .` or `scripts/dev.sh make BUILD=/build test`. Run frontend/analyzer tests with `npm test` inside `web/`.
- **[`e2e.py`](e2e.py):** Black-box end-to-end test suite against a running playground instance. Covers all playground and upstream Alumina examples, PTY terminal behavior, assembly/IR listings, sharing, malformed requests, resource bombs, and sandbox isolation:

  ```sh
  docker compose up --build -d
  uv run tests/e2e.py                               # full suite (~2 minutes)
  uv run tests/e2e.py sandbox bombs                 # specific test groups
  uv run tests/e2e.py --url http://localhost:8081   # custom target URL
  ```

- **[`sandbox/`](sandbox):** Standalone Alumina programs that attempt to escape the sandbox (disallowed syscalls, filesystem reads, outbound sockets). They run as part of `e2e.py sandbox`, and can also be pasted directly into any playground instance; each line of output reports one check.
- **[`fuzz.py`](fuzz.py):** Sends malformed HTTP requests and WebSocket frames at high volume to verify the server handles invalid input without crashing or leaking resources.
- **[`sigv4.py`](sigv4.py):** Cross-checks `libraries/s3` AWS Signature Version 4 signing against `botocore`.

All tests except `sigv4.py` run on every push in [CI](../.github/workflows/playground.yml) across `amd64` and `arm64`. Passing commits on `master` publish container images; branches matching `ci/*` also run CI without opening a pull request.
