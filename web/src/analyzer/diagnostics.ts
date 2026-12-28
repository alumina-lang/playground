import type { Text } from "./offsets";
import type { Diagnostic, Range, Related } from "./types";

/** Diagnostic in the format of `aluminac --diagnostics json` */
export interface RawDiagnostic {
  level: Related["level"];
  message: string;
  file?: string;
  line?: number;
  column?: number;
  end_line?: number;
  end_column?: number;
  lint?: string;
  related?: RawDiagnostic[];
}

export const PROGRAM = "main.alu";

function rangeOf(raw: RawDiagnostic, text: Text): Range | undefined {
  if (raw.file !== PROGRAM || raw.line === undefined) return undefined;
  const from = text.fromLineColumn(raw.line, raw.column ?? 1);
  const to = text.fromLineColumn(raw.end_line ?? raw.line, raw.end_column ?? (raw.column ?? 1) + 1);
  return { from, to: Math.max(from, to) };
}

function relatedOf(raw: RawDiagnostic, text: Text): Related {
  const range = rangeOf(raw, text);
  return {
    level: raw.level,
    message: raw.message,
    range,
    place: raw.file && !range ? `${libraryPath(raw.file)}:${raw.line}` : undefined,
  };
}

/**
 * Shorten the path of a library file, e.g. `/usr/local/share/alumina/std/io/mod.alu` to
 * `std/io/mod.alu`.
 */
function libraryPath(path: string): string {
  return path.replace(/^.*?\/(?=(?:std|libc)\/)/, "");
}

export function readDiagnostic(raw: RawDiagnostic, text: Text): Diagnostic {
  const related = (raw.related ?? []).map((other) => relatedOf(other, text));
  const own = relatedOf(raw, text);
  // Show errors in library code at the location in the program that caused them.
  if (!own.range) {
    const cause = related.find((other) => other.range);
    if (cause) own.range = cause.range;
  }
  let line = 0;
  let column = 0;
  if (own.range) {
    const before = text.text.slice(0, own.range.from);
    line = before.split("\n").length;
    column = own.range.from - before.lastIndexOf("\n");
  }
  return { ...own, line, column, lint: raw.lint, related };
}

/**
 * Parse the compiler's output, which contains one JSON diagnostic per line and possibly plain-text
 * messages from the linker.
 */
export function readCompilerOutput(output: string, text: Text): { diagnostics: Diagnostic[]; other: string } {
  const diagnostics: Diagnostic[] = [];
  const other: string[] = [];
  for (const line of output.split("\n")) {
    if (line.startsWith('{"level"')) {
      try {
        diagnostics.push(readDiagnostic(JSON.parse(line) as RawDiagnostic, text));
        continue;
      } catch {
        // The line may be incomplete if the output was truncated.
      }
    }
    other.push(line);
  }
  return { diagnostics, other: other.join("\n").trim() };
}
