/** Symbol kinds, in the same order as `TargetKind` in `aluminac::analysis` */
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
  /** Range in the program, if the location is in the program */
  range?: Range;
  /** Description of the location if it is outside of the program */
  place?: string;
}

export interface Diagnostic extends Related {
  /** Line number starting at 1, or 0 if the location is outside of the program */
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
  /** Offset at which to insert `use` declarations */
  importAt: number;
}

export interface Hover extends Range {
  kind: Kind;
  code: string;
  path: string;
  documentation: string;
}

export interface Definition extends Range {
  /** Path of the file in the standard library, or undefined if the definition is in the program */
  file?: string;
}

export interface Completion {
  name: string;
  kind: Kind;
  code: string;
  /**
   * Sort key: 0 for members and local variables, and higher for symbols that are declared further
   * away
   */
  distance: number;
  /** Path to import when the completion is accepted, or an empty string */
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

/** Requests that the worker supports. All positions are UTF-16 offsets, as in the editor. */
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
