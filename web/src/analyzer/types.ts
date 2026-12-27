/** What a name can stand for, in the order of `TargetKind` in `aluminac::analysis` */
export const KINDS = [
  "module", "struct", "enum", "enum-variant", "protocol", "type-alias", "type-parameter", "builtin-type",
  "function", "method", "macro", "macro-parameter", "static", "const", "variable", "parameter", "field",
] as const;

export type Kind = (typeof KINDS)[number];

export interface Range {
  from: number;
  to: number;
}

export interface Related {
  level: "error" | "warning" | "note" | "hint";
  message: string;
  /** Where it is in the program, if it is there */
  range?: Range;
  /** Where it is otherwise */
  place?: string;
}

export interface Diagnostic extends Related {
  /** From 1, or 0 if it is not in the program */
  line: number;
  column: number;
  lint?: string;
  related: Related[];
}

export interface Token extends Range {
  kind: Kind;
  isDeclaration: boolean;
  isLibrary: boolean;
}

export interface Symbol extends Range {
  name: string;
  kind: Kind;
  depth: number;
  isTest: boolean;
}

export interface Hint {
  at: number;
  type: string;
}

export interface Analysis {
  diagnostics: Diagnostic[];
  tokens: Token[];
  symbols: Symbol[];
  hints: Hint[];
  /** Where to add a `use` */
  importAt: number;
}

export interface Hover extends Range {
  kind: Kind;
  code: string;
  path: string;
  documentation: string;
}

export interface Definition extends Range {
  /** Of the standard library, or none if it is in the program */
  file?: string;
}

export interface Completion {
  name: string;
  kind: Kind;
  code: string;
  /** 0 for members and local variables, and more the further away it is declared */
  distance: number;
  /** The path that has to be imported */
  import: string;
  place: [number, number, number];
}

export interface Call {
  code: string;
  argument: number;
  documentation: string;
}

export interface SourceFile {
  path: string;
  text: string;
}

/** What can be asked of the worker. All positions are in UTF-16 code units, as in the editor. */
export interface Methods {
  start(): void;
  analyze(text: string): Analysis;
  hover(text: string, at: number): Hover | null;
  definition(text: string, at: number): Definition | null;
  occurrences(text: string, at: number): Range[];
  complete(text: string, at: number): Completion[];
  documentation(text: string, at: number, place: [number, number, number]): string;
  call(text: string, at: number): Call | null;
  source(path: string): SourceFile | null;
}
