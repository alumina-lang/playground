import type { Action, Profile } from "../run/job";

export interface Example {
  id: string;
  name: string;
  detail: string;
  /** Action and build profile to select when the example is opened */
  action?: Action;
  profile?: Profile;
}

const sources = import.meta.glob<string>("./*.alu", { query: "?raw", import: "default" });

export const EXAMPLES: { name: string; examples: Example[] }[] = [
  {
    name: "Getting started",
    examples: [
      { id: "hello", name: "Hello, world", detail: "A minimal Alumina program" },
      { id: "tour", name: "Language tour", detail: "Structs, enums, switch, loops, and strings" },
      { id: "errors", name: "Errors and options", detail: "Result, Option, and the ? operator" },
      { id: "memory", name: "Memory and defer", detail: "Manual allocation, defer, and ownership" },
      { id: "collections", name: "Collections", detail: "Vectors, hash maps, sets, and sorting" },
    ],
  },
  {
    name: "Language features",
    examples: [
      { id: "protocols", name: "Protocols and mixins", detail: "Generic constraints and dynamic dispatch" },
      { id: "closures", name: "Closures and iterators", detail: "Explicit captures and lazy iterator pipelines" },
      { id: "macros", name: "Macros", detail: "Compile-time code generation" },
      { id: "reflection", name: "Compile-time reflection", detail: "Serialize any struct to JSON with zero runtime cost" },
      { id: "coroutines", name: "Coroutines", detail: "Resumable generator functions" },
      { id: "tests", name: "Unit tests", detail: "Run individual tests from the editor gutter", action: "test" },
    ],
  },
  {
    name: "Linux environment",
    examples: [
      { id: "processes", name: "Processes and files", detail: "Spawn child processes and read their output" },
      { id: "threads", name: "Threads and channels", detail: "Concurrent work with threads and channels" },
      { id: "network", name: "TCP client and server", detail: "Loopback client and server in one program" },
      { id: "regex", name: "Regular expressions", detail: "Parse structured log lines with regex" },
    ],
  },
  {
    name: "Just for fun",
    examples: [
      { id: "donut", name: "Spinning donut", detail: "ASCII 3D torus animation" },
      { id: "mandelbrot", name: "Mandelbrot set", detail: "24-bit ANSI color fractal", profile: "release" },
      { id: "life", name: "Game of Life", detail: "Terminal cellular automaton" },
      { id: "guess", name: "Guess the number", detail: "Interactive terminal game" },
      { id: "vectorized", name: "Auto-vectorization", detail: "Inspect the optimized assembly", action: "asm", profile: "release" },
    ],
  },
];

export function findExample(id: string): Example | undefined {
  return EXAMPLES.flatMap(({ examples }) => examples).find((example) => example.id === id);
}

export async function loadExample(id: string): Promise<string> {
  const load = sources[`./${id}.alu`];
  if (!load) throw new Error(`Unknown example "${id}".`);
  return load();
}
