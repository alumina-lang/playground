import wasmUrl from "../generated/analyzer.wasm?url";
import sysrootUrl from "../generated/sysroot.bin?url";
import { Engine } from "./engine";

export interface Request {
  id: number;
  method: string;
  params: unknown[];
}

export type Response = { id: number; result: unknown } | { id: number; error: string };

async function load(): Promise<Engine> {
  const [module, sysroot] = await Promise.all([
    WebAssembly.compileStreaming(fetch(wasmUrl)),
    fetch(sysrootUrl).then((response) => response.arrayBuffer()),
  ]);
  return Engine.create(module, new Uint8Array(sysroot));
}

const engine = load();
let last: Promise<unknown> = engine;

self.onmessage = ({ data }: MessageEvent<Request>) => {
  // Process requests sequentially, because they share the same WebAssembly memory.
  last = last.catch(() => {}).then(async () => {
    const { id, method, params } = data;
    try {
      const target = (await engine) as unknown as Record<string, (...params: unknown[]) => unknown>;
      self.postMessage({ id, result: method === "start" ? undefined : await target[method](...params) } satisfies Response);
    } catch (error) {
      self.postMessage({ id, error: String(error) } satisfies Response);
    }
  });
};
