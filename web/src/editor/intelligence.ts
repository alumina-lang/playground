import {
  autocompletion, snippet, type Completion as EditorCompletion, type CompletionContext, type CompletionResult,
} from "@codemirror/autocomplete";
import { setDiagnostics, type Action, type Diagnostic as EditorDiagnostic } from "@codemirror/lint";
import { StateEffect, StateField, type EditorState, type Extension, type Range as DecorationRange } from "@codemirror/state";
import {
  Decoration, EditorView, ViewPlugin, WidgetType, hoverTooltip, keymap, showTooltip,
  type DecorationSet, type Tooltip, type ViewUpdate,
} from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import type { Analyzer } from "../analyzer/client";
import type { Analysis, Call, Completion, Definition, Diagnostic, Hover } from "../analyzer/types";
import { debounce, element } from "../ui/dom";
import { findFixes, type Fix } from "./fixes";
import { renderCode, renderInline, renderMarkdown } from "./markdown";

/** Dependencies that the page provides to the editor extensions */
export interface Host {
  analyzer: Analyzer;
  onAnalysis(analysis: Analysis): void;
  /** Navigate to a definition in the standard library. */
  onDefinition(definition: Definition): void;
}

const setAnalysis = StateEffect.define<Analysis>();

class TypeHint extends WidgetType {
  constructor(private readonly type: string) {
    super();
  }

  override eq(other: TypeHint): boolean {
    return other.type === this.type;
  }

  toDOM(): HTMLElement {
    const text = this.type.length > 48 ? `${this.type.slice(0, 47)}…` : this.type;
    return element("span", { class: "type-hint", title: this.type, attributes: { "aria-hidden": "true" } }, `: ${text}`);
  }
}

interface Annotations {
  names: DecorationSet;
  hints: DecorationSet;
  analysis?: Analysis;
}

const annotations = StateField.define<Annotations>({
  create: () => ({ names: Decoration.none, hints: Decoration.none }),
  update(value, transaction) {
    if (transaction.docChanged) {
      value = { ...value, names: value.names.map(transaction.changes), hints: value.hints.map(transaction.changes) };
    }
    for (const effect of transaction.effects) {
      if (!effect.is(setAnalysis)) continue;
      const analysis = effect.value;
      const { length } = transaction.newDoc;
      const names: DecorationRange<Decoration>[] = analysis.tokens
        .filter((token) => token.from < token.to && token.to <= length)
        .map((token) => Decoration.mark({
          class: `name-${token.kind}${token.isDeclaration ? " name-declaration" : ""}${token.isLibrary ? " name-library" : ""}`,
        }).range(token.from, token.to));
      const hints = analysis.hints
        .filter((hint) => hint.at <= length)
        .map((hint) => Decoration.widget({ widget: new TypeHint(hint.type), side: 1 }).range(hint.at));
      value = { names: Decoration.set(names, true), hints: Decoration.set(hints, true), analysis };
    }
    return value;
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.names),
    EditorView.decorations.from(field, (value) => value.hints),
  ],
});

export function currentAnalysis(state: EditorState): Analysis | undefined {
  return state.field(annotations, false)?.analysis;
}

// -- Diagnostics --

export function applyFix(view: EditorView, fix: Fix): void {
  view.dispatch({ changes: fix.changes, userEvent: "input.fix", scrollIntoView: false });
  view.focus();
}

export function renderDiagnostic(diagnostic: Diagnostic): HTMLElement {
  const message = element("div", { class: "diagnostic-message" });
  renderInline(diagnostic.message, message);
  const result = element("div", { class: `diagnostic-text diagnostic-${diagnostic.level}` }, message);
  for (const related of diagnostic.related) {
    if (related.level === "note" && related.message.startsWith("in instantiation of")) continue;
    const line = element("div", { class: `diagnostic-related diagnostic-related-${related.level}` });
    renderInline(related.message, line);
    if (related.place) line.append(element("span", { class: "diagnostic-place" }, ` ${related.place}`));
    result.append(line);
  }
  return result;
}

/** Display diagnostics from the analyzer or the compiler in the editor. */
export function showDiagnostics(view: EditorView, diagnostics: Diagnostic[], importAt: number): void {
  const { doc } = view.state;
  const shown: EditorDiagnostic[] = [];
  for (const diagnostic of diagnostics) {
    if (!diagnostic.range || diagnostic.range.to > doc.length) continue;
    const { from, to } = diagnostic.range;
    // Only underline the first line of ranges that span multiple lines.
    const end = Math.min(to, doc.lineAt(from).to);
    shown.push({
      from,
      to: Math.max(end, from),
      severity: diagnostic.level === "error" ? "error" : diagnostic.level === "warning" ? "warning" : "info",
      message: diagnostic.message,
      renderMessage: () => renderDiagnostic(diagnostic),
      markClass: /^unused_(?!must)/.test(diagnostic.lint ?? "") ? "unused" : undefined,
      actions: findFixes(doc.toString(), diagnostic, importAt).map((fix): Action => ({
        name: fix.name,
        apply: (view) => applyFix(view, fix),
      })),
    });
  }
  view.dispatch(setDiagnostics(view.state, shown));
}

// -- Analysis --

function analysis(host: Host): Extension {
  return ViewPlugin.define((view) => {
    let isRunning = false;
    let isOutdated = false;

    const analyze = async () => {
      if (isRunning) {
        isOutdated = true;
        return;
      }
      isRunning = true;
      const { doc } = view.state;
      try {
        const result = await host.analyzer.ask("analyze", doc.toString());
        // Discard the result if the program has changed. Another analysis is already queued.
        if (view.state.doc.eq(doc)) {
          view.dispatch({ effects: setAnalysis.of(result) });
          showDiagnostics(view, result.diagnostics, result.importAt);
          host.onAnalysis(result);
        }
      } catch (error) {
        console.warn(error);
      } finally {
        isRunning = false;
        if (isOutdated) {
          isOutdated = false;
          later();
        }
      }
    };
    const later = debounce(120, () => void analyze());
    void analyze();

    return {
      update(update: ViewUpdate) {
        if (update.docChanged) later();
      },
      destroy: () => later.cancel(),
    };
  });
}

// -- Completion --

const KEYWORDS: [string, string?][] = [
  ["break"], ["const", "const ${NAME}: ${i32} = ${};"], ["continue"], ["defer", "defer ${};"], ["dyn"],
  ["else"], ["enum", "enum ${Name} {\n\t${}\n}"], ["false"], ["fn", "fn ${name}(${}) {\n\t${}\n}"],
  ["for", "for ${item} in ${items} {\n\t${}\n}"], ["if"], ["impl", "impl ${Type} {\n\t${}\n}"], ["let"],
  ["loop", "loop {\n\t${}\n}"], ["macro", "macro ${name}($${value}) {\n\t${}\n}"], ["mixin"], ["mod"], ["null"],
  ["protocol", "protocol ${Name}<Self> {\n\t${}\n}"], ["return"], ["static"], ["struct", "struct ${Name} {\n\t${}\n}"],
  ["switch", "switch ${value} {\n\t${pattern} => ${},\n\t_ => {}\n}"], ["true"], ["type"], ["use"],
  ["when"], ["while", "while ${condition} {\n\t${}\n}"], ["yield"],
];

const KEYWORD_COMPLETIONS: EditorCompletion[] = KEYWORDS.map(([label, template]) => {
  const plain: EditorCompletion = { label, type: "keyword", boost: -5 };
  return template ? { ...plain, apply: snippet(template) } : plain;
});

const TEST_COMPLETION: EditorCompletion = {
  label: "#[test]", type: "keyword", detail: "unit test", apply: snippet("#[test]\nfn test_${name}() {\n\t${}\n}"),
};

/** Split a function signature into its parameters and the parts before and after them. */
export function splitSignature(code: string): { before: string; parameters: string[]; after: string } {
  let start = -1;
  let depth = 0;
  let angles = 0;
  const parameters: string[] = [];
  let last = 0;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (start < 0) {
      // Skip parentheses in the generic parameters, as in `F: Fn(i32)`.
      if (c === "<") angles++;
      else if (c === ">" && code[i - 1] !== "-") angles--;
      else if (c === "(" && angles === 0) start = last = i + 1;
      continue;
    }
    if ("([{<".includes(c)) depth++;
    else if ((")]}".includes(c) || (c === ">" && code[i - 1] !== "-")) && depth > 0) depth--;
    else if (c === "," && depth === 0) {
      parameters.push(code.slice(last, i));
      last = i + 1;
    } else if (c === ")") {
      if (code.slice(last, i).trim()) parameters.push(code.slice(last, i));
      return { before: code.slice(0, start), parameters, after: code.slice(i) };
    }
  }
  return { before: code, parameters: [], after: "" };
}

function detailOf(completion: Completion, isMember: boolean): string {
  const { kind, code } = completion;
  if (kind === "function" || kind === "method" || kind === "macro") {
    const { parameters, after } = splitSignature(code);
    const shown = parameters.map((parameter) => parameter.trim());
    if (isMember) shown.shift();
    return `(${shown.join(", ")})${after.slice(1)}`;
  }
  if (kind === "variable" || kind === "parameter" || kind === "field") {
    const type = /:\s*([^]*)$/.exec(code);
    return type ? type[1] : "";
  }
  return "";
}

function toEditorCompletion(
  completion: Completion, isMember: boolean, describe: () => Promise<Node | null>, importAt: () => number,
): EditorCompletion {
  const { name, kind, distance } = completion;
  const isMacro = kind === "macro";
  const isFunction = kind === "function" || kind === "method";
  const count = splitSignature(completion.code).parameters.length - (isMember ? 1 : 0);

  return {
    label: name,
    displayLabel: isMacro ? `${name}!` : name,
    type: kind,
    detail: completion.import ? `use ${completion.import.replace(/::[^:]+$/, "")}` : detailOf(completion, isMember),
    boost: distance === 0 ? 3 : distance === 1 ? 2 : distance < 100 ? 0 : -30,
    info: describe,
    apply(view, _completion, from, to) {
      if (completion.import) {
        // Insert the import first, as a separate undo step.
        const at = importAt();
        if (at <= from) {
          const line = `use ${completion.import};\n${needsEmptyLine(view, at) ? "\n" : ""}`;
          view.dispatch({ changes: { from: at, insert: line } });
          from += line.length;
          to += line.length;
        }
      }
      const next = view.state.sliceDoc(to, to + 2);
      if (isFunction && !/^(\(|::)/.test(next) && !isImport(view.state, from)) {
        if (count > 0) snippet(`${name}(\${})`)(view, _completion, from, to);
        else view.dispatch({ changes: { from, to, insert: `${name}()` }, selection: { anchor: from + name.length + 2 } });
      } else if (isMacro && !next.startsWith("!") && !isImport(view.state, from)) {
        snippet(count > 0 ? `${name}!(\${})` : `${name}!()`)(view, _completion, from, to);
      } else view.dispatch({ changes: { from, to, insert: name }, selection: { anchor: from + name.length } });
    },
  };
}

/** Whether an empty line is needed to separate an inserted `use` from the code that follows */
function needsEmptyLine(view: EditorView, at: number): boolean {
  const line = view.state.doc.lineAt(at);
  return at === 0 && !line.text.startsWith("use ") && line.text.trim() !== "";
}

function isImport(state: EditorState, at: number): boolean {
  const before = state.sliceDoc(Math.max(0, at - 2000), at);
  return /(?:^|[;}\n])\s*use\s[^;]*$/.test(before);
}

function isInText(state: EditorState, at: number): boolean {
  const { name } = syntaxTree(state).resolveInner(at, -1);
  return name === "string" || name === "comment" || name === "docComment" || /string|comment/i.test(name);
}

function completion(host: Host): Extension {
  const complete = async (context: CompletionContext): Promise<CompletionResult | null> => {
    const { state, pos } = context;
    const attribute = context.matchBefore(/#\[?\w*/);
    if (attribute) return { from: attribute.from, options: [TEST_COMPLETION] };
    const word = context.matchBefore(/\w*/);
    const from = word?.from ?? pos;
    const before = state.sliceDoc(Math.max(0, from - 2), from);
    const isMember = /[^.\d]\.$|^\.$|\w\.$/.test(before) && before !== "..";
    const isPath = before.endsWith("::");
    if (!context.explicit && !isMember && !isPath && from === pos) return null;
    if (/^\d/.test(state.sliceDoc(from, pos)) || isInText(state, from)) return null;

    const text = state.doc.toString();
    const found = await host.analyzer.ask("complete", text, pos).catch(() => null);
    if (!found || context.aborted) return null;
    const importAt = () => currentAnalysis(state)?.importAt ?? 0;
    const options = found.map((completion) => {
      const describe = async () => {
        const documentation = await host.analyzer.ask("documentation", text, pos, completion.place).catch(() => "");
        return renderInfo(completion.code, completion.import, documentation);
      };
      return toEditorCompletion(completion, isMember, describe, importAt);
    });
    if (!isMember && !isPath) options.push(...KEYWORD_COMPLETIONS);
    return { from, options, validFor: isMember || isPath || from < pos ? /^\w*$/ : undefined };
  };
  return autocompletion({
    override: [complete],
    icons: false,
    activateOnTypingDelay: 60,
    maxRenderedOptions: 80,
    addToOptions: [{
      render: (completion) => element("span", { class: `kind kind-${completion.type}`, attributes: { "aria-hidden": "true" } }),
      position: 20,
    }],
  });
}

// -- Hover and symbol information --

function renderInfo(code: string, path: string, documentation: string): HTMLElement {
  const result = element("div", { class: "info" });
  if (code) {
    const pre = element("pre", { class: "info-code" });
    renderCode(code, pre);
    result.append(pre);
  }
  if (path) result.append(element("div", { class: "info-path" }, path));
  if (documentation) result.append(renderMarkdown(documentation));
  return result;
}

const DOCS = "https://docs.alumina-lang.net";

/**
 * Get the URL of a symbol's API documentation. Returns undefined if the page cannot be determined
 * reliably.
 */
function documentationLink(hover: Hover): string | undefined {
  const path = hover.kind === "module" ? hover.code.replace(/^mod /, "") : hover.path;
  if (!/^std(::\w+)*$/.test(path)) return undefined;
  const page = `${DOCS}/${path.split("::").join("/")}`;
  if (hover.kind === "module") return `${page}/`;
  if (["struct", "enum", "protocol", "macro", "builtin-type"].includes(hover.kind)) return `${page}.html`;
  if (hover.kind === "method") return `${page.replace(/\/(\w+)$/, ".html#item.$1")}`;
  return `${page.replace(/\/(\w+)$/, "/#item.$1")}`;
}

function hover(host: Host): Extension {
  return hoverTooltip(async (view, position) => {
    const { doc } = view.state;
    if (isInText(view.state, position)) return null;
    const found = await host.analyzer.ask("hover", doc.toString(), position).catch(() => null);
    if (!found || !view.state.doc.eq(doc)) return null;
    return {
      pos: found.from,
      end: found.to,
      above: true,
      create: () => {
        const dom = renderInfo(found.code, found.path, found.documentation);
        dom.classList.add("info-hover");
        const link = documentationLink(found);
        if (link) {
          dom.append(element("a", { class: "info-link", href: link, target: "_blank", rel: "noopener" }, "Documentation"));
        }
        return { dom };
      },
    };
  }, { hoverTime: 250 });
}

// -- Signature help --

const setCall = StateEffect.define<{ call: Call; at: number } | null>();

const callTooltip = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(setCall)) continue;
      if (!effect.value) return null;
      const { call, at } = effect.value;
      return { pos: at, above: true, strictSide: true, create: () => ({ dom: renderCall(call) }) };
    }
    return value && transaction.docChanged ? { ...value, pos: transaction.changes.mapPos(value.pos) } : value;
  },
  provide: (field) => showTooltip.from(field),
});

function renderCall(call: Call): HTMLElement {
  const { before, parameters, after } = splitSignature(call.code);
  const code = element("pre", { class: "info-code" }, before);
  // The last parameter of a macro can be variadic and match any number of arguments.
  const isLast = parameters.length > 0 && call.argument >= parameters.length && parameters[parameters.length - 1].endsWith("...");
  const active = isLast ? parameters.length - 1 : call.argument;
  parameters.forEach((parameter, i) => {
    if (i > 0) code.append(",");
    code.append(i === active ? element("strong", {}, parameter) : parameter);
  });
  code.append(after);
  const result = element("div", { class: "info info-call" }, code);
  const [summary] = call.documentation.split("\n\n");
  if (summary) result.append(renderMarkdown(summary));
  return result;
}

function signatures(host: Host): Extension {
  const plugin = ViewPlugin.define((view) => {
    const update = debounce(60, async () => {
      const { state } = view;
      const at = state.selection.main.head;
      const isInCall = state.selection.main.empty && !isInText(state, at)
        && /[(,]/.test(state.sliceDoc(Math.max(0, at - 400), at));
      const call = isInCall ? await host.analyzer.ask("call", state.doc.toString(), at).catch(() => null) : null;
      if (!view.state.doc.eq(state.doc) || view.state.selection.main.head !== at) return;
      if (call || view.state.field(callTooltip)) view.dispatch({ effects: setCall.of(call && { call, at }) });
    });
    return {
      update(change: ViewUpdate) {
        const isShown = change.state.field(callTooltip) !== null;
        const isTyping = change.transactions.some((transaction) => transaction.isUserEvent("input"));
        if (change.docChanged && (isShown || (isTyping && /[(,]\s?$/.test(textBefore(change.state))))) update();
        else if (change.selectionSet && isShown) update();
      },
      destroy: () => update.cancel(),
    };
  });
  return [
    callTooltip,
    plugin,
    keymap.of([{
      key: "Escape",
      run(view) {
        if (!view.state.field(callTooltip)) return false;
        view.dispatch({ effects: setCall.of(null) });
        return true;
      },
    }]),
  ];
}

function textBefore(state: EditorState): string {
  const { head } = state.selection.main;
  return state.sliceDoc(Math.max(0, head - 3), head);
}

// -- Occurrences of the symbol at the cursor --

const setOccurrences = StateEffect.define<DecorationSet>();

const occurrences = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setOccurrences)) return effect.value;
    return transaction.docChanged ? value.map(transaction.changes) : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const occurrenceMark = Decoration.mark({ class: "occurrence" });

function highlightOccurrences(host: Host): Extension {
  return [
    occurrences,
    ViewPlugin.define((view) => {
      const update = debounce(150, async () => {
        const { state } = view;
        const at = state.selection.main.head;
        const isName = /\w/.test(state.sliceDoc(Math.max(0, at - 1), at + 1)) && !isInText(state, at);
        const ranges = isName && host.analyzer.isReady
          ? await host.analyzer.ask("occurrences", state.doc.toString(), at).catch(() => [])
          : [];
        if (!view.state.doc.eq(state.doc)) return;
        if (ranges.length === 0 && view.state.field(occurrences).size === 0) return;
        view.dispatch({
          effects: setOccurrences.of(
            ranges.length > 1 ? Decoration.set(ranges.map(({ from, to }) => occurrenceMark.range(from, to)), true) : Decoration.none,
          ),
        });
      });
      return {
        update(change: ViewUpdate) {
          if (change.selectionSet || change.docChanged) update();
        },
        destroy: () => update.cancel(),
      };
    }),
  ];
}

export function reveal(view: EditorView, from: number, to = from): void {
  view.dispatch({
    selection: { anchor: from, head: to },
    effects: EditorView.scrollIntoView(from, { y: "center" }),
  });
  view.focus();
}

async function goToDefinition(host: Host, view: EditorView, at: number): Promise<void> {
  const definition = await host.analyzer.ask("definition", view.state.doc.toString(), at).catch(() => null);
  if (!definition) return;
  if (definition.file) host.onDefinition(definition);
  else reveal(view, definition.from, definition.to);
}

// -- Rename --

const setRename = StateEffect.define<Tooltip | null>();

const renameTooltip = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setRename)) return effect.value;
    return transaction.docChanged ? null : value;
  },
  provide: (field) => showTooltip.from(field),
});

async function rename(host: Host, view: EditorView): Promise<void> {
  const { doc } = view.state;
  const text = doc.toString();
  const at = view.state.selection.main.head;
  const [definition, ranges] = await Promise.all([
    host.analyzer.ask("definition", text, at).catch(() => null),
    host.analyzer.ask("occurrences", text, at).catch(() => []),
  ]);
  if (!definition || definition.file || ranges.length === 0 || !view.state.doc.eq(doc)) return;
  const range = ranges.find(({ from, to }) => from <= at && at <= to) ?? ranges[0];
  const name = text.slice(range.from, range.to);

  const input = element("input", {
    class: "rename", value: name, spellcheck: false, size: Math.max(name.length + 4, 14),
    attributes: { "aria-label": "New name", autocapitalize: "off", autocomplete: "off" },
  });
  const close = () => {
    view.dispatch({ effects: setRename.of(null) });
    view.focus();
  };
  input.onkeydown = (event) => {
    event.stopPropagation();
    if (event.key === "Escape") close();
    if (event.key !== "Enter") return;
    const isValid = /^[A-Za-z_]\w*$/.test(input.value);
    input.classList.toggle("invalid", !isValid);
    if (!isValid) return;
    view.dispatch({
      changes: ranges.map(({ from, to }) => ({ from, to, insert: input.value })),
      effects: setRename.of(null),
      userEvent: "input.rename",
    });
    view.focus();
  };
  input.onblur = () => {
    if (view.state.field(renameTooltip)) view.dispatch({ effects: setRename.of(null) });
  };
  view.dispatch({
    effects: setRename.of({
      pos: range.from,
      above: false,
      create: () => ({
        dom: element("div", { class: "info info-rename" }, input, element("span", {}, `${ranges.length} ${ranges.length === 1 ? "match" : "matches"}, Enter to rename`)),
        mount: () => {
          input.focus();
          input.select();
        },
      }),
    }),
  });
}

/** All editor extensions that use the analyzer */
export function intelligence(host: Host): Extension {
  return [
    annotations,
    analysis(host),
    completion(host),
    hover(host),
    signatures(host),
    highlightOccurrences(host),
    renameTooltip,
    keymap.of([
      {
        key: "F12",
        run(view) {
          void goToDefinition(host, view, view.state.selection.main.head);
          return true;
        },
      },
      {
        key: "F2",
        run(view) {
          void rename(host, view);
          return true;
        },
      },
    ]),
    EditorView.domEventHandlers({
      mousedown(event, view) {
        if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return false;
        const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (at === null) return false;
        event.preventDefault();
        void goToDefinition(host, view, at);
        return true;
      },
      // Style symbols as links while the modifier key is pressed.
      keydown: (event, view) => void view.dom.classList.toggle("is-linking", event.ctrlKey || event.metaKey),
      keyup: (event, view) => void view.dom.classList.toggle("is-linking", event.ctrlKey || event.metaKey),
    }),
  ];
}
