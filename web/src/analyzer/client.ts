import type { Methods } from "./types";
import type { Request, Response } from "./worker";

/** How long the worker can take before something must be wrong, in milliseconds */
const PATIENCE = 8000;

interface Pending {
  resolve(result: unknown): void;
  reject(error: Error): void;
}

/** Talks to the worker with the compiler's front end */
export class Analyzer {
  private worker?: Worker;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private timer?: number;
  private failures = 0;

  /** Whether it has loaded and works */
  isReady = false;
  /** Whether there is no point in asking it anything */
  isBroken = false;

  constructor(private readonly onChange: () => void) {
    this.start();
  }

  private start(): void {
    this.isReady = false;
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.worker = worker;
    worker.onmessage = ({ data }: MessageEvent<Response>) => {
      const pending = this.pending.get(data.id);
      this.pending.delete(data.id);
      this.watch();
      if (this.isReady) this.failures = 0;
      if ("error" in data) pending?.reject(new Error(data.error));
      else pending?.resolve(data.result);
    };
    worker.onerror = () => this.restart();
    this.ask("start").then(
      () => {
        this.isReady = true;
        this.onChange();
      },
      () => {
        this.isBroken = true;
        this.onChange();
      },
    );
  }

  /** Something can be too much for it, and it cannot be interrupted. */
  private restart(): void {
    this.worker?.terminate();
    const pending = [...this.pending.values()];
    this.pending.clear();
    clearTimeout(this.timer);
    if (++this.failures > 3) this.isBroken = true;
    else this.start();
    this.onChange();
    for (const { reject } of pending) reject(new Error("the analyzer had to be restarted"));
  }

  private watch(): void {
    clearTimeout(this.timer);
    if (this.pending.size === 0 || !this.isReady) return;
    this.timer = window.setTimeout(() => this.restart(), PATIENCE);
  }

  ask<M extends keyof Methods>(method: M, ...params: Parameters<Methods[M]>): Promise<ReturnType<Methods[M]>> {
    if (this.isBroken) return Promise.reject(new Error("the analyzer does not work"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (result: unknown) => void, reject });
      this.worker!.postMessage({ id, method, params } satisfies Request);
      if (this.pending.size === 1) this.watch();
    });
  }
}
