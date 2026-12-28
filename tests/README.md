# Tests

**Unit tests** are next to the code. `docker build --target test .` runs those in Alumina, or `scripts/dev.sh make BUILD=/build test`; `npm test` in `web/` those in TypeScript.

**[e2e.py](e2e.py)** tests a playground that is running, from the outside: all examples (the page's and Alumina's own), the terminal, listings, shares, broken requests, and programs that misbehave.

```sh
docker compose up --build -d
uv run tests/e2e.py                 # all of it, about 2 minutes
uv run tests/e2e.py sandbox bombs   # some of it
uv run tests/e2e.py --url http://localhost:8081   # somewhere else
```

**[sandbox/](sandbox)** are the programs that try to get out. They are part of the above (`sandbox`), but they are ordinary programs, so they can be pasted into any playground. Each line of their output is something that was tried.

**[fuzz.py](fuzz.py)** sends broken HTTP requests and WebSocket frames, thousands a second, and sees whether the server minds.

**[sigv4.py](sigv4.py)** compares the signatures of `libraries/s3` with those of botocore.

All but the last run [for each push](../.github/workflows/playground.yml), on amd64 and arm64. On `master`, the images that have passed are published. A branch `ci/…` is tested without a pull request.
