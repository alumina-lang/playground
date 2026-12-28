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

/** Outcome of running the compiler or a program */
export interface Outcome {
  code: number | null;
  signal: number | null;
  /** The limit that was exceeded, or "stopped" if the run was canceled */
  reason: "stopped" | "time" | "cpu" | "memory" | "output" | null;
  seconds: number;
  cpu_seconds: number;
  memory: number;
  output: string;
}

export interface Artifact {
  kind: "asm" | "llvm-ir";
  text: string;
  /** Source line for each line of `text`, or 0 if there is none */
  lines: number[];
  truncated: boolean;
}

/**
 * Complete result of a job. `compiled` and `exited` contain the original JSON of the events,
 * because the signature covers their exact text.
 */
export interface Result {
  job: Job;
  compiled?: string;
  exited?: string;
  output: Uint8Array<ArrayBuffer>;
  signature?: string;
}

export const PROFILES = [
  { id: "debug", name: "Debug", detail: "Unoptimized, with debug checks", opt: "0", debug: true },
  { id: "release", name: "Release", detail: "Optimized (-O2), checks disabled", opt: "2", debug: false },
  { id: "fastest", name: "Fastest", detail: "Max optimization (-O3)", opt: "3", debug: false },
  { id: "smallest", name: "Smallest", detail: "Optimize for size (-Os)", opt: "s", debug: false },
] as const;

export type Profile = (typeof PROFILES)[number]["id"];

export function profileOf(job: Job): Profile {
  return PROFILES.find(({ opt, debug }) => opt === job.opt && debug === job.debug)?.id ?? "debug";
}

const SIGNALS: Record<number, [string, string]> = {
  4: ["SIGILL", "illegal instruction"],
  5: ["SIGTRAP", "trace/breakpoint trap"],
  6: ["SIGABRT", "aborted"],
  7: ["SIGBUS", "bus error"],
  8: ["SIGFPE", "arithmetic error"],
  9: ["SIGKILL", "killed"],
  11: ["SIGSEGV", "segmentation fault or stack overflow"],
  13: ["SIGPIPE", "broken pipe"],
  15: ["SIGTERM", "terminated"],
  31: ["SIGSYS", "disallowed syscall"],
};

export function duration(seconds: number): string {
  if (seconds < 0.001) return `${Math.max(1, Math.round(seconds * 1e6))} µs`;
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  return `${seconds.toFixed(seconds < 10 ? 2 : 1)} s`;
}

export function size(bytes: number): string {
  return bytes < 1 << 20 ? `${Math.round(bytes / 1024)} KiB` : `${(bytes / (1 << 20)).toFixed(1)} MiB`;
}

/** Short description of an outcome, and whether it is a success */
export function describeOutcome(outcome: Outcome): { isGood: boolean; text: string } {
  switch (outcome.reason) {
    case "stopped": return { isGood: false, text: "Stopped" };
    case "time": return { isGood: false, text: "Timed out" };
    case "cpu": return { isGood: false, text: "CPU time limit exceeded" };
    case "memory": return { isGood: false, text: "Memory limit exceeded" };
    case "output": return { isGood: false, text: "Output size limit exceeded" };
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
