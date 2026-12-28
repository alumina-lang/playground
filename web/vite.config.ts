import { defineConfig, type Plugin } from "vite";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const compressBrotli = promisify(brotliCompress);
const compressGzip = promisify(gzip);

/** Compress assets at build time. The server only serves precompressed files. */
function compressed(): Plugin {
  return {
    name: "compressed",
    apply: "build",
    enforce: "post",
    // Run after all files are written, because other plugins may still modify them before that.
    async writeBundle({ dir }, bundle) {
      await Promise.all(Object.keys(bundle).map(async (name) => {
        if (/\.(woff2|png|ico)$/.test(name)) return;
        const path = join(dir!, name);
        const content = await readFile(path);
        if (content.length < 1024) return;
        const [br, gz] = await Promise.all([
          compressBrotli(content, {
            params: {
              [constants.BROTLI_PARAM_QUALITY]: 11,
              [constants.BROTLI_PARAM_LGWIN]: 22,
              [constants.BROTLI_PARAM_SIZE_HINT]: content.length,
            },
          }),
          compressGzip(content, { level: 9 }),
        ]);
        await Promise.all([writeFile(`${path}.br`, br), writeFile(`${path}.gz`, gz)]);
      }));
    },
  };
}

const server = process.env.PLAYGROUND_SERVER ?? "http://127.0.0.1:8080";

export default defineConfig({
  plugins: [compressed()],
  build: { target: "es2022", assetsInlineLimit: 0, chunkSizeWarningLimit: 1000 },
  worker: { format: "es" },
  server: {
    port: 5173,
    proxy: {
      // The server rejects WebSocket connections from other origins.
      "/api": { target: server, ws: true, changeOrigin: true, headers: { origin: server } },
    },
  },
});
