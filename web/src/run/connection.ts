import type { Artifact, Job, Outcome, Result } from "./job";

export interface Listener {
  onQueue(position: number): void;
  onStage(stage: "compile" | "run" | "listing"): void;
  onCompiled(outcome: Outcome): void;
  onArtifact(artifact: Artifact): void;
  onOutput(data: Uint8Array<ArrayBuffer>): void;
  onExited(outcome: Outcome): void;
  /**
   * Called once, after all other events. `error` is set if the run failed for a reason other than
   * the program itself, such as a lost connection.
   */
  onEnd(result: Result, error?: string): void;
}

/** Runs a single job over a WebSocket */
export class Connection {
  private readonly socket: WebSocket;
  private readonly chunks: Uint8Array[] = [];
  private readonly result: Result;
  private hasEnded = false;

  constructor(job: Job, size: { rows: number; cols: number }, private readonly listener: Listener) {
    this.result = { job, output: new Uint8Array() };
    this.socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/run`);
    this.socket.binaryType = "arraybuffer";
    this.socket.onopen = () => this.socket.send(JSON.stringify({ ...job, ...size }));
    this.socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      if (typeof data === "string") this.receive(data);
      else {
        const chunk = new Uint8Array(data);
        this.chunks.push(chunk);
        listener.onOutput(chunk);
      }
    };
    this.socket.onclose = () => this.end("Lost connection to the server.");
  }

  private receive(text: string): void {
    const event = JSON.parse(text) as { type: string } & Record<string, unknown>;
    switch (event.type) {
      case "queued":
        this.listener.onQueue(event.position as number);
        break;
      case "stage":
        this.listener.onStage(event.stage as "compile" | "run" | "listing");
        break;
      case "compiled":
        this.result.compiled = text;
        this.listener.onCompiled(event as unknown as Outcome);
        break;
      case "artifact":
        this.listener.onArtifact(event as unknown as Artifact);
        break;
      case "exited":
        this.result.exited = text;
        this.listener.onExited(event as unknown as Outcome);
        break;
      case "error":
        this.end(event.message as string);
        break;
      case "done":
        this.result.signature = event.signature as string;
        this.end();
        break;
      default:
    }
  }

  private end(error?: string): void {
    if (this.hasEnded) return;
    this.hasEnded = true;
    const output = new Uint8Array(this.chunks.reduce((length, chunk) => length + chunk.length, 0));
    let at = 0;
    for (const chunk of this.chunks) {
      output.set(chunk, at);
      at += chunk.length;
    }
    this.result.output = output;
    this.listener.onEnd(this.result, error);
    this.socket.close();
  }

  private send(data: string | Uint8Array<ArrayBuffer>): void {
    if (this.socket.readyState === WebSocket.OPEN && !this.hasEnded) this.socket.send(data);
  }

  write(text: string): void {
    this.send(new TextEncoder().encode(text));
  }

  resize(rows: number, cols: number): void {
    this.send(JSON.stringify({ type: "resize", rows, cols }));
  }

  stop(): void {
    if (this.socket.readyState === WebSocket.CONNECTING) this.end("Stopped");
    else this.send(JSON.stringify({ type: "kill" }));
  }

  /** Close the connection without reporting any further events. */
  abandon(): void {
    this.hasEnded = true;
    this.socket.close();
  }
}
