import type { Action, Profile } from "../run/job";

export interface Example {
  id: string;
  name: string;
  detail: string;
  /** What it is best looked at with, if not by running it */
  action?: Action;
  profile?: Profile;
}

const sources = import.meta.glob<string>("./*.alu", { query: "?raw", import: "default" });

export const EXAMPLES: { name: string; examples: Example[] }[] = [
  {
    name: "First steps",
    examples: [
      { id: "hello", name: "Hello, world", detail: "Where everything starts" },
      { id: "tour", name: "A quick tour", detail: "Structs, enums, switch, loops and strings" },
      { id: "errors", name: "Errors and options", detail: "Result, Option and the ? operator" },
      { id: "memory", name: "Memory and defer", detail: "Allocate it, free it, and find what you did not" },
      { id: "collections", name: "Collections", detail: "Vectors, hash maps, sets and sorting" },
    ],
  },
  {
    name: "The language",
    examples: [
      { id: "protocols", name: "Protocols and mixins", detail: "Generics that say what they need, and dynamic dispatch" },
      { id: "closures", name: "Closures and iterators", detail: "Captures you can see, and lazy pipelines" },
      { id: "macros", name: "Macros", detail: "Code that writes code" },
      { id: "reflection", name: "Compile-time reflection", detail: "Print any struct as JSON, with no runtime cost" },
      { id: "coroutines", name: "Coroutines", detail: "Functions that stop halfway" },
      { id: "tests", name: "Unit tests", detail: "Run them one by one from the margin", action: "test" },
    ],
  },
  {
    name: "A whole Linux box",
    examples: [
      { id: "processes", name: "Processes and files", detail: "Run uname and friends, and read what they say" },
      { id: "threads", name: "Threads and channels", detail: "Share work between threads" },
      { id: "network", name: "TCP client and server", detail: "Both ends of a connection, in one program" },
      { id: "regex", name: "Regular expressions", detail: "Take a log file apart" },
    ],
  },
  {
    name: "Just for fun",
    examples: [
      { id: "donut", name: "Spinning donut", detail: "3D graphics, if you squint" },
      { id: "mandelbrot", name: "Mandelbrot set", detail: "Fractals in 24-bit color", profile: "release" },
      { id: "life", name: "Game of Life", detail: "Evolution in the terminal" },
      { id: "guess", name: "Guess the number", detail: "A game that waits for your input" },
      { id: "vectorized", name: "Look, no loops", detail: "See what the optimizer makes of it", action: "asm", profile: "release" },
    ],
  },
];

export function findExample(id: string): Example | undefined {
  return EXAMPLES.flatMap(({ examples }) => examples).find((example) => example.id === id);
}

export async function loadExample(id: string): Promise<string> {
  const load = sources[`./${id}.alu`];
  if (!load) throw new Error(`There is no example "${id}".`);
  return load();
}
