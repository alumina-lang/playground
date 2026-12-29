import type { Diagnostic } from "../analyzer/types";

export interface Change {
  from: number;
  to: number;
  insert: string;
}

export interface Fix {
  name: string;
  changes: Change[];
}

/** Find a whole word in a range of the text. Returns -1 if it is not found. */
function findWord(text: string, word: string, from: number, to: number): number {
  for (let at = text.indexOf(word, from); at >= 0 && at + word.length <= to; at = text.indexOf(word, at + 1)) {
    if (!/\w/.test(text[at - 1] ?? "") && !/\w/.test(text[at + word.length] ?? "")) return at;
  }
  return -1;
}

/** Derive quick fixes from a diagnostic and its hints. */
export function findFixes(text: string, diagnostic: Diagnostic, importAt: number): Fix[] {
  const { range, message, lint, related } = diagnostic;
  if (!range) return [];
  const fixes: Fix[] = [];

  for (const { level, message: hint } of related) {
    if (level !== "hint") continue;
    // Other hints mention an import that should be removed.
    for (const [, path] of hint.matchAll(/\badd `use ([\w:]+);`/g)) {
      const isFirst = importAt === 0 && !/^\s*(?:use |$)/.test(text.split("\n", 1)[0]);
      fixes.push({
        name: `Add use ${path}`,
        changes: [{ from: importAt, to: importAt, insert: `use ${path};\n${isFirst ? "\n" : ""}` }],
      });
    }
    const similar = /^did you mean `([^`]+)`\?/.exec(hint);
    const wrong = /[`']([^`']+)[`']/.exec(message);
    if (similar && wrong) {
      const at = findWord(text, wrong[1], range.from, range.to);
      if (at >= 0) {
        // The hint includes the `!` of a macro, but the name in the message does not.
        const end = at + wrong[1].length;
        const to = similar[1].endsWith("!") && text[end] === "!" ? end + 1 : end;
        fixes.push({
          name: `Change to ${similar[1]}`,
          changes: [{ from: at, to, insert: similar[1] }],
        });
      }
    }
  }

  const unused = /`(\w+)`/.exec(message);
  if (unused && (lint === "unused_variable" || lint === "unused_parameter")) {
    const at = findWord(text, unused[1], range.from, range.to);
    if (at >= 0) fixes.push({ name: `Rename to _${unused[1]}`, changes: [{ from: at, to: at, insert: "_" }] });
  }
  if (lint === "unused_import") {
    const start = text.lastIndexOf("\n", range.from - 1) + 1;
    const end = text.indexOf("\n", range.to);
    const line = text.slice(start, end < 0 ? text.length : end);
    // Only remove simple imports. A list (`use a::{b, c}`) may contain other names that are used.
    if (/^\s*use [^{}]*;\s*$/.test(line)) {
      fixes.push({ name: "Remove unused import", changes: [{ from: start, to: end < 0 ? text.length : end + 1, insert: "" }] });
    }
  }
  return fixes;
}
