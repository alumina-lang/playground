import { HighlightStyle, StreamLanguage, foldService, syntaxHighlighting, type StringStream } from "@codemirror/language";
import { tags } from "@lezer/highlight";

const KEYWORDS = new Set((
  "as const dyn enum extern fn impl is let macro mixin mod mut protocol self Self static struct type typeof union use Fn"
).split(" "));
const CONTROL = new Set("break continue defer else for if in loop return switch when while yield".split(" "));
const TYPES = new Set("bool f32 f64 i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize void".split(" "));
const ATOMS = new Set("true false null".split(" "));

interface State {
  /** Nesting depth of block comments */
  comments: number;
  inString: boolean;
  inAttribute: number;
  /** Expected kind of the next identifier, based on the preceding keyword */
  expected: "" | "function" | "type" | "module";
  /** Indentation of the line that contains each open bracket */
  brackets: number[];
}

function string(stream: StringStream, state: State): string {
  while (!stream.eol()) {
    const next = stream.next();
    if (next === "\\") stream.next();
    else if (next === '"') {
      state.inString = false;
      break;
    }
  }
  return "string";
}

function comment(stream: StringStream, state: State): string {
  while (!stream.eol()) {
    if (stream.match("*/")) {
      if (--state.comments === 0) break;
    } else if (stream.match("/*")) state.comments++;
    else stream.next();
  }
  return "comment";
}

/**
 * Syntax highlighting based on single tokens, which is available immediately
 *
 * Highlighting that depends on what a name refers to is added by `intelligence.ts` after the
 * analysis.
 */
export const alumina = StreamLanguage.define<State>({
  name: "alumina",
  startState: () => ({ comments: 0, inString: false, inAttribute: 0, expected: "", brackets: [] }),
  copyState: (state) => ({ ...state, brackets: state.brackets.slice() }),
  token(stream, state) {
    if (state.comments > 0) return comment(stream, state);
    if (state.inString) return string(stream, state);
    if (stream.eatSpace()) return null;

    if (stream.match("///") || stream.match("//!")) {
      stream.skipToEnd();
      return "docComment";
    }
    if (stream.match("//")) {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.match("/*")) {
      state.comments = 1;
      return comment(stream, state);
    }
    if (stream.match(/^#!?\[/)) {
      state.inAttribute = 1;
      return "meta";
    }
    if (stream.match(/^b?"/)) {
      state.inString = true;
      return string(stream, state);
    }
    if (stream.match(/^'(?:\\(?:x[0-9a-fA-F]{2}|.)|[^\\'])'/)) return "string";
    if (stream.match(/^0(?:x[\da-fA-F_]+|b[01_]+|o[0-7_]+)(?:[iu](?:8|16|32|64|128|size))?\b/)) return "number";
    if (stream.match(/^\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?(?:[iu](?:8|16|32|64|128|size)|f32|f64)?/)) return "number";
    if (stream.match(/^\$\w*/)) return "special";

    const expected = state.expected;
    if (stream.match(/^[A-Za-z_]\w*/)) {
      const word = stream.current();
      state.expected = "";
      if (state.inAttribute) return "meta";
      if (ATOMS.has(word)) return "bool";
      if (CONTROL.has(word)) return "controlKeyword";
      if (KEYWORDS.has(word)) {
        if (word === "fn" || word === "macro") state.expected = "function";
        else if (["struct", "enum", "protocol", "type", "union", "dyn"].includes(word)) state.expected = "type";
        else if (word === "mod") state.expected = "module";
        return "keyword";
      }
      if (TYPES.has(word)) return "typeName";
      if (expected === "function") return "function";
      if (expected === "type") return "typeName";
      if (expected === "module") return "namespace";
      if (stream.match(/^!(?=[\s([{])/, false)) {
        stream.next();
        return "macroName";
      }
      if (/^[A-Z][A-Z\d_]+$/.test(word)) return "constant";
      if (/^[A-Z]/.test(word)) return "typeName";
      if (stream.match(/^\s*(?:::\s*<.*?>)?\s*\(/, false)) return "function";
      if (stream.match(/^\s*::(?!\s*<)/, false)) return "namespace";
      return "variable";
    }

    const next = stream.next();
    if (next === "[" || next === "(" || next === "{") {
      state.brackets.push(stream.indentation());
      if (next === "[" && state.inAttribute) state.inAttribute++;
      return "bracket";
    }
    if (next === "]" || next === ")" || next === "}") {
      state.brackets.pop();
      if (next === "]" && state.inAttribute && --state.inAttribute === 0) return "meta";
      return "bracket";
    }
    if (state.inAttribute) return "meta";
    return /[,;:.]/.test(next ?? "") ? "punctuation" : "operator";
  },
  indent(state, textAfter, context) {
    if (state.comments > 0 || state.inString) return null;
    const { brackets } = state;
    if (brackets.length === 0) return 0;
    const outer = brackets[brackets.length - 1];
    return /^\s*[\])}]/.test(textAfter) ? outer : outer + context.unit;
  },
  tokenTable: {
    docComment: tags.docComment,
    function: tags.function(tags.variableName),
    macroName: tags.macroName,
    constant: tags.constant(tags.variableName),
    special: tags.special(tags.variableName),
    controlKeyword: tags.controlKeyword,
    namespace: tags.namespace,
    variable: tags.variableName,
  },
  languageData: {
    commentTokens: { line: "//", block: { open: "/*", close: "*/" } },
    closeBrackets: { brackets: ["(", "[", "{", '"'] },
    indentOnInput: /^\s*[\])}]$/,
    wordChars: "_",
  },
});

/** Simplified syntax highlighting for x86-64 and AArch64 assembly */
export const assembly = StreamLanguage.define<{ isStart: boolean }>({
  name: "assembly",
  startState: () => ({ isStart: true }),
  token(stream, state) {
    if (stream.sol()) state.isStart = true;
    if (stream.eatSpace()) return null;
    if (stream.match(/^(?:# |\/\/).*/)) return "comment";
    if (stream.match(/^"(?:[^"\\]|\\.)*"/)) return "string";
    if (stream.sol() && stream.match(/^.*:$/)) return "label";
    if (state.isStart) {
      state.isStart = false;
      if (stream.match(/^\.\w+/)) return "meta";
      if (stream.match(/^[\w.]+/)) return "keyword";
    }
    if (stream.match(/^(?:[xwvqdsb]\d{1,2}|sp|[xw]zr|lr)\b/)
      || stream.match(/^(?:[re]?(?:[abcd]x|[sd]i|[sb]p|ip)|[abcd][lh]|[sd]il|[sb]pl|r\d{1,2}[dwb]?|[xyz]mm\d{1,2}|k[0-7]|[cdefgs]s)\b/)) {
      return "register";
    }
    if (stream.match(/^(?:(?:byte|[dq]?word|[xyz]mmword) ptr|offset|short)\b/)) return "keyword";
    if (stream.match(/^[$#]?-?(?:0x[\da-fA-F]+|\d+)\b/)) return "number";
    if (stream.match(/^[A-Za-z_.][\w.]*(?:::[^\s,()]+)*/)) return "variable";
    stream.next();
    return null;
  },
  tokenTable: {
    label: tags.function(tags.variableName),
    register: tags.typeName,
    variable: tags.variableName,
  },
});

export const llvmIr = StreamLanguage.define<object>({
  name: "llvm-ir",
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^;.*/)) return "comment";
    if (stream.match(/^c?"(?:[^"\\]|\\.)*"/)) return "string";
    if (stream.match(/^%(?:"[^"]*"|[\w.$-]+)/)) return "variable";
    if (stream.match(/^@(?:"[^"]*"|[\w.$-]+(?:::[^\s,(]+)*)/)) return "function";
    if (stream.sol() && stream.match(/^[\w."$-]+:/)) return "label";
    if (stream.match(/^-?(?:0x[\da-fA-F]+|\d+(?:\.\d+(?:e[+-]\d+)?)?)\b/)) return "number";
    if (stream.match(/^(?:i\d+|ptr|void|float|double|label|x)\b/)) return "typeName";
    if (stream.match(/^(?:true|false|null|undef|poison|zeroinitializer)\b/)) return "bool";
    if (stream.match(/^[a-z_][\w.]*/)) return "keyword";
    stream.next();
    return null;
  },
  tokenTable: {
    function: tags.function(tags.variableName),
    label: tags.function(tags.variableName),
    variable: tags.variableName,
  },
});

/** The colors of these classes are defined in `styles/code.css`, because they depend on the theme. */
export const highlightStyle = HighlightStyle.define([
  { tag: tags.comment, class: "tok-comment" },
  { tag: tags.docComment, class: "tok-doc" },
  { tag: tags.keyword, class: "tok-keyword" },
  { tag: tags.controlKeyword, class: "tok-control" },
  { tag: tags.bool, class: "tok-atom" },
  { tag: tags.string, class: "tok-string" },
  { tag: tags.number, class: "tok-number" },
  { tag: tags.typeName, class: "tok-type" },
  { tag: tags.namespace, class: "tok-namespace" },
  { tag: tags.function(tags.variableName), class: "tok-function" },
  { tag: tags.macroName, class: "tok-macro" },
  { tag: tags.constant(tags.variableName), class: "tok-constant" },
  { tag: tags.special(tags.variableName), class: "tok-parameter" },
  { tag: tags.variableName, class: "tok-variable" },
  { tag: tags.meta, class: "tok-meta" },
  { tag: tags.punctuation, class: "tok-punctuation" },
  { tag: tags.operator, class: "tok-operator" },
]);

/** Fold from a line that ends with an opening bracket to the next line with the same indentation. */
export const folding = foldService.of((state, from, to) => {
  const line = state.doc.lineAt(from);
  if (!/[{([]\s*(?:\/\/.*)?$/.test(line.text)) return null;
  const indentation = /^\s*/.exec(line.text)![0].length;
  for (let number = line.number + 1; number <= state.doc.lines; number++) {
    const other = state.doc.line(number);
    if (/^\s*$/.test(other.text)) continue;
    const depth = /^\s*/.exec(other.text)![0].length;
    if (depth > indentation) continue;
    if (!/^\s*[})\]]/.test(other.text)) return null;
    const end = state.doc.line(number - 1).to;
    return end > to ? { from: to, to: end } : null;
  }
  return null;
});

export const highlighting = syntaxHighlighting(highlightStyle);
