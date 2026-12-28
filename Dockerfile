# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------------------------
# toolchain: build dependencies and development tools (also used by scripts/dev.sh)
# ---------------------------------------------------------------------------------------------
FROM ubuntu:24.04 AS toolchain

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates curl gnupg git make gcc g++ libc6-dev python3 strace gdb \
        libzstd-dev zlib1g-dev libcurl4-openssl-dev && \
    mkdir -p /etc/apt/keyrings && \
    curl --proto '=https' -fsSL https://apt.llvm.org/llvm-snapshot.gpg.key | gpg --dearmor -o /etc/apt/keyrings/llvm.gpg && \
    echo "deb [signed-by=/etc/apt/keyrings/llvm.gpg] https://apt.llvm.org/noble/ llvm-toolchain-noble-22 main" > /etc/apt/sources.list.d/llvm.list && \
    apt-get update && \
    apt-get install -y --no-install-recommends llvm-22-dev && \
    rm -rf /var/lib/apt/lists/*

COPY scripts/fetch.sh scripts/versions.env /opt/scripts/
RUN set -eu; . /opt/scripts/versions.env; fetch=/opt/scripts/fetch.sh; cd /tmp; \
    case $(uname -m) in \
    x86_64) \
        aluminac=d37c4ef1aac215b939053b07096b7770423cf93bcfd42876d16204e3331d4810 \
        cli=x64 cli_sum=d38d9a22ef398489e1eb291b2dea41467487020fe8280c2311dbbad9ba663a34 \
        wasi=x86_64 wasi_sum=b761e3a0721dbae9c09a0059e5fdb2bf917d1b4a8a7b430fb3b5aafb0984b2c4 ;; \
    aarch64) \
        aluminac=ba9e341644935d6807243ee4be46f37e32be4cca586d664b86eebd22b4ac8cf0 \
        cli=arm64 cli_sum=519e8648004a725a3bb566bdb3f3134946df4c9d7fcda6be5cf67d237d2b0921 \
        wasi=arm64 wasi_sum=f7e243dff54d60bcc576e94d6166b69f410f2500ae4a9ceef34315be10e77971 ;; \
    esac; \
    $fetch "$ALUMINA_REPO/releases/download/v$ALUMINAC_BOOTSTRAP/aluminac-$ALUMINAC_BOOTSTRAP-$(uname -m)-linux.tar.gz" $aluminac aluminac.tar.gz; \
    mkdir -p /opt/aluminac-bootstrap && tar -xzf aluminac.tar.gz -C /opt/aluminac-bootstrap --strip-components=1; \
    $fetch "https://github.com/tree-sitter/tree-sitter/releases/download/v$TREE_SITTER_VERSION/tree-sitter-linux-$cli.gz" $cli_sum tree-sitter.gz; \
    gunzip -c tree-sitter.gz > /usr/local/bin/tree-sitter && chmod +x /usr/local/bin/tree-sitter; \
    $fetch "https://github.com/tree-sitter/tree-sitter/archive/refs/tags/v$TREE_SITTER_VERSION.tar.gz" \
        8e012493b2103e0471d3aba8048b73bc1a3138132974e2fd8bfb89a63e62f478 tree-sitter.tar.gz; \
    mkdir -p /opt/tree-sitter && tar -xzf tree-sitter.tar.gz -C /opt/tree-sitter --strip-components=1; \
    make -C /opt/tree-sitter -j8 >/dev/null && make -C /opt/tree-sitter install >/dev/null && ldconfig; \
    $fetch "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-$WASI_SDK_VERSION/wasi-sdk-$WASI_SDK_VERSION.0-$wasi-linux.tar.gz" $wasi_sum wasi-sdk.tar.gz; \
    mkdir -p /opt/wasi-sdk && tar -xzf wasi-sdk.tar.gz -C /opt/wasi-sdk --strip-components=1; \
    rm -rf /tmp/*

ENV LLVM_CONFIG=/usr/bin/llvm-config-22 TREE_SITTER_JS_RUNTIME=native WASI_SDK=/opt/wasi-sdk TREE_SITTER=/opt/tree-sitter
WORKDIR /src

# ---------------------------------------------------------------------------------------------
# alumina: aluminac with any patches from patches/ applied, installed in /opt/alumina
# ---------------------------------------------------------------------------------------------
FROM toolchain AS alumina

COPY scripts /src/scripts
COPY patches /src/patches
RUN scripts/alumina.sh /src/alumina && \
    scripts/build-aluminac.sh /src/alumina /build/alumina && \
    make -C alumina -o /build/alumina/release/aluminac RELEASE=1 BUILD_ROOT=/build/alumina PREFIX=/opt/alumina install

# ---------------------------------------------------------------------------------------------
# build: the web and runner binaries, and the WebAssembly analyzer
# ---------------------------------------------------------------------------------------------
FROM alumina AS build

COPY Makefile /src/
COPY libraries /src/libraries
COPY src /src/src
RUN make BUILD=/build all

# Unit tests: docker build --target test .
#
# This is a separate target, because some tests require a kernel with Landlock and seccomp, which is
# not available when building for another architecture under emulation.
FROM build AS test
RUN make BUILD=/build test

# Build artifacts that the page needs, for running `npm run dev` without a toolchain (see README.md)
FROM scratch AS page-assets
COPY --from=build /build/web /

# ---------------------------------------------------------------------------------------------
# page: the browser UI
# ---------------------------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM node:24-slim AS page

WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY web ./
COPY --from=page-assets / src/generated/
RUN npm test && npm run build

# ---------------------------------------------------------------------------------------------
# web: production image of the web server
# ---------------------------------------------------------------------------------------------
FROM ubuntu:24.04 AS web

# The package lists are in a cache mount, so they do not have to be removed from the image.
RUN --mount=type=cache,target=/var/lib/apt/lists --mount=type=cache,target=/var/cache/apt \
    apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends libcurl4t64 ca-certificates && \
    find / -xdev -perm /6000 -type f -exec chmod a-s {} +
COPY --from=build /build/playground-web /usr/local/bin/playground-web
COPY --from=page /web/dist /usr/local/share/playground

LABEL org.opencontainers.image.source=https://github.com/alumina-lang/playground org.opencontainers.image.licenses=MIT
USER 47632:47632
ENV PLAYGROUND_ASSETS=/usr/local/share/playground
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/playground-web"]

# ---------------------------------------------------------------------------------------------
# runner: production image of the runner. Untrusted programs can read most files in this image.
# ---------------------------------------------------------------------------------------------
FROM ubuntu:24.04 AS runner-base

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates curl gnupg gcc libc6-dev procps tree && \
    mkdir -p /etc/apt/keyrings && \
    curl --proto '=https' -fsSL https://apt.llvm.org/llvm-snapshot.gpg.key | gpg --dearmor -o /etc/apt/keyrings/llvm.gpg && \
    echo "deb [signed-by=/etc/apt/keyrings/llvm.gpg] https://apt.llvm.org/noble/ llvm-toolchain-noble-22 main" > /etc/apt/sources.list.d/llvm.list && \
    apt-get update && \
    apt-get install -y --no-install-recommends libllvm22 && \
    apt-get purge -y curl gnupg ca-certificates && \
    apt-get autoremove -y && \
    rm -rf /var/lib/apt/lists/* /etc/apt/keyrings /etc/apt/sources.list.d/llvm.list && \
    # Remove set-user-ID and set-group-ID bits as a precaution. `no_new_privs` already disables
    # them.
    find / -xdev -perm /6000 -type f -exec chmod a-s {} + && \
    # Use an uncommon user ID, because the kernel applies some limits per user across containers.
    echo 'alumina:x:47631:47631:Alumina:/work:/bin/sh' >> /etc/passwd && \
    echo 'alumina:x:47631:' >> /etc/group && \
    mkdir /work && chown 47631:47631 /work

USER 47631:47631
WORKDIR /work
ENV ALUMINA_SYSROOT=/usr/local/share/alumina PLAYGROUND_ALUMINAC=/usr/local/bin/aluminac
EXPOSE 7000
ENTRYPOINT ["/usr/local/bin/playground-runner"]

FROM runner-base AS runner
LABEL org.opencontainers.image.source=https://github.com/alumina-lang/playground org.opencontainers.image.licenses=MIT
COPY --from=alumina /opt/alumina /usr/local
COPY --from=build /build/playground-runner /usr/local/bin/playground-runner
