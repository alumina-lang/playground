import { readCompilerOutput } from "../analyzer/diagnostics";
import { Text } from "../analyzer/offsets";
import type { Diagnostic } from "../analyzer/types";

export type Action = "run" | "test" | "check" | "asm" | "llvm-ir";

export interface Job {
  source: string;
  action: Action;
  opt: string;
  debug: boolean;
  library?: boolean;
  args?: string[];
}

/** How the compiler or a program ended */
export interface Outcome {
  code: number | null;
  signal: number | null;
  /** Which limit it ran into, or that somebody stopped it */
  reason: "stopped" | "time" | "cpu" | "memory" | "output" | null;
  seconds: number;
  cpu_seconds: number;
  memory: number;
  output: string;
}

export interface Artifact {
  kind: "asm" | "llvm-ir";
  text: string;
  /** For each line, the line of the program that it comes from, or 0 */
  lines: number[];
  truncated: boolean;
}

/** All that a job has resulted in. This is also what can be shared, so it has the original events. */
export interface Result {
  job: Job;
  compiled?: string;
  exited?: string;
  output: Uint8Array<ArrayBuffer>;
  signature?: string;
}

export const PROFILES = [
  { id: "debug", name: "Debug", detail: "with checks, not optimized", opt: "0", debug: true },
  { id: "release", name: "Release", detail: "optimized (-O2), no checks", opt: "2", debug: false },
  { id: "fastest", name: "Fastest", detail: "optimized the most (-O3)", opt: "3", debug: false },
  { id: "smallest", name: "Smallest", detail: "optimized for size (-Os)", opt: "s", debug: false },
] as const;

export type Profile = (typeof PROFILES)[number]["id"];

export function profileOf(job: Job): Profile {
  return PROFILES.find(({ opt, debug }) => opt === job.opt && debug === job.debug)?.id ?? "debug";
}

const SIGNALS: Record<number, [string, string]> = {
  4: ["SIGILL", "an illegal instruction"],
  5: ["SIGTRAP", "a trap"],
  6: ["SIGABRT", "it aborted, e.g. after a panic"],
  7: ["SIGBUS", "a bus error"],
  8: ["SIGFPE", "an arithmetic error, e.g. a division by zero"],
  9: ["SIGKILL", "it was killed"],
  11: ["SIGSEGV", "invalid memory access, or the stack is full"],
  13: ["SIGPIPE", "nobody reads what it writes"],
  15: ["SIGTERM", "it was terminated"],
  31: ["SIGSYS", "a system call that is not allowed here"],
};

export function duration(seconds: number): string {
  if (seconds < 0.001) return `${Math.max(1, Math.round(seconds * 1e6))} µs`;
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  return `${seconds.toFixed(seconds < 10 ? 2 : 1)} s`;
}

export function size(bytes: number): string {
  return bytes < 1 << 20 ? `${Math.round(bytes / 1024)} KiB` : `${(bytes / (1 << 20)).toFixed(1)} MiB`;
}

/** How something ended, in a few words, and whether that was well */
export function describeOutcome(outcome: Outcome): { isGood: boolean; text: string } {
  switch (outcome.reason) {
    case "stopped": return { isGood: false, text: "Stopped" };
    case "time": return { isGood: false, text: "Stopped: it took too long" };
    case "cpu": return { isGood: false, text: "Stopped: it used too much processor time" };
    case "memory": return { isGood: false, text: "Stopped: it used too much memory" };
    case "output": return { isGood: false, text: "Stopped: it wrote too much" };
    default:
  }
  if (outcome.signal !== null) {
    const [name, meaning] = SIGNALS[outcome.signal] ?? [`signal ${outcome.signal}`, ""];
    return { isGood: false, text: `Killed by ${name}${meaning && ` (${meaning})`}` };
  }
  return { isGood: outcome.code === 0, text: `Exited with code ${outcome.code}` };
}

export function readProblems(source: string, outcome: Outcome): { diagnostics: Diagnostic[]; other: string } {
  return readCompilerOutput(outcome.output, new Text(source));
}
