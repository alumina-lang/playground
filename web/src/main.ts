import "@fontsource/fira-sans/latin-400.css";
import "@fontsource/fira-sans/latin-500.css";
import "@fontsource/fira-sans/latin-ext-400.css";
import "@fontsource/source-code-pro/latin-400.css";
import "@fontsource/source-code-pro/latin-600.css";
import "@fontsource/source-code-pro/latin-ext-400.css";
import "./styles/page.css";
import "./styles/code.css";

import { undo } from "@codemirror/commands";
import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { Analyzer } from "./analyzer/client";
import type { Analysis, Diagnostic } from "./analyzer/types";
import { createEditor, setText, typeHints } from "./editor/editor";
import { clearTestResults, findRunnables, runGutter, showRunnables, showTestResult } from "./editor/gutter";
import { applyFix, intelligence, renderDiagnostic, reveal, showDiagnostics } from "./editor/intelligence";
import { findFixes } from "./editor/fixes";
import { linkable } from "./editor/links";
import { EXAMPLES, findExample, loadExample, type Example } from "./examples";
import version from "./generated/version.txt?raw";
import { addKeys, followKeyboard } from "./keys";
import { Library } from "./library";
import { Listing } from "./listings";
import { Output } from "./results";
import { Connection } from "./run/connection";
import { PROFILES, profileOf, type Action, type Job, type Result } from "./run/job";
import { decodeBase64, getConfig, getShare, share, type Config } from "./run/share";
import { applyTheme, change, settings } from "./settings";
import { copy, showDialog, toast } from "./ui/dialog";
import { debounce, element, find } from "./ui/dom";
import { showMenu } from "./ui/menu";

type View = "code" | "output" | "asm" | "llvm-ir";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl+";
const isWide = matchMedia("(min-width: 900px)");
/** Whether there is no place for the button that chooses how it is compiled */
const isNarrow = matchMedia("(max-width: 559px)");

// -- What there is on the page --

let config: Config | undefined;
let view: View = "code";
/** The one of the results that is shown next to the program */
let resultView: Exclude<View, "code"> = "output";
let connection: Connection | undefined;
let lastResult: Result | undefined;
let analysis: Analysis | undefined;
/** What was last chosen for this program, which the button does again */
let preferred: "run" | "test" = "run";

const progress = find("progress");
const statusProblems = find<HTMLButtonElement>("status-problems");
const statusMessage = find<HTMLButtonElement>("status-message");

const analyzer = new Analyzer(() => {
  document.body.dataset.analyzer = analyzer.isBroken ? "broken" : analyzer.isReady ? "ready" : "loading";
});
document.body.dataset.analyzer = "loading";

const save = debounce(300, () => {
  try {
    localStorage.setItem("program", editor.state.doc.toString());
  } catch {}
});

const editor = createEditor(find("editor"), "", [
  Prec.highest(keymap.of([
    { key: "Mod-Enter", run: () => (void start(defaultAction()), true) },
    { key: "Mod-Shift-Enter", run: () => (void start("test"), true) },
  ])),
  runGutter((test) => void start(test ? "test" : "run", test)),
  typeHints.of(EditorView.editorAttributes.of({ class: settings.typeHints ? "" : "no-type-hints" })),
  intelligence({ analyzer, onAnalysis, onDefinition: (definition) => void library.open(definition) }),
  linkable((line) => {
    if (resultView !== "output" && isWide.matches) listing.link(line ?? 0, line !== null);
  }),
  EditorView.updateListener.of((update) => {
    if (update.docChanged) onChange();
    if (update.docChanged || update.selectionSet) showStatus();
  }),
]);

const library = new Library(analyzer, () => editor.focus());
const listing = new Listing(editor);
const output = new Output(
  (diagnostic) => goTo(diagnostic),
  (line, column) => goToPlace(line, column),
  (test, isGood) => showTestResult(editor, test, isGood),
  (text) => connection?.write(text),
  (rows, cols) => connection?.resize(rows, cols),
);

// -- Views --

function show(next: View): void {
  view = next;
  if (next !== "code") resultView = next;
  document.body.dataset.view = view;
  document.body.dataset.result = resultView;
  for (const button of document.querySelectorAll<HTMLElement>("[data-view][role=tab]")) {
    const isCurrent = button.closest("#mobile-views") ? button.dataset.view === view : button.dataset.view === resultView;
    button.ariaSelected = String(isCurrent);
  }
  find("output").hidden = resultView !== "output";
  find("listing").hidden = resultView === "output";
  if (resultView === "output") listing.hide();
  else if (next !== "code") {
    listing.reapply();
    void updateListing();
  }
}

function goTo(diagnostic: Diagnostic): void {
  if (!diagnostic.range || diagnostic.range.from > editor.state.doc.length) return;
  library.close();
  if (!isWide.matches) show("code");
  reveal(editor, diagnostic.range.from);
}

function goToPlace(line: number, column: number): void {
  if (line > editor.state.doc.lines) return;
  library.close();
  if (!isWide.matches) show("code");
  const { from, to } = editor.state.doc.line(line);
  reveal(editor, Math.min(from + column - 1, to));
}

function showStatus(): void {
  const { head } = editor.state.selection.main;
  const line = editor.state.doc.lineAt(head);
  find("status-position").textContent = `${line.number}:${head - line.from + 1}`;

  // What is wrong in this line. (There is no pointer to hover with on a phone.)
  const here = analysis?.diagnostics.find(({ range }) => range && range.from <= line.to && range.from >= line.from);
  statusMessage.hidden = !here;
  if (here) {
    statusMessage.textContent = here.message;
    statusMessage.className = here.level;
    statusMessage.onclick = () => explain(here);
  }
}

function explain(diagnostic: Diagnostic): void {
  const fixes = findFixes(editor.state.doc.toString(), diagnostic, analysis?.importAt ?? 0);
  const dialog = showDialog(
    diagnostic.level === "error" ? "Error" : "Warning", "explanation",
    renderDiagnostic(diagnostic),
    element("div", { class: "actions" }, ...fixes.map((fix) => element("button", {
      class: "primary",
      onclick: () => {
        dialog.close();
        applyFix(editor, fix);
      },
    }, fix.name))),
  );
}

function onAnalysis(result: Analysis): void {
  analysis = result;
  const errors = result.diagnostics.filter(({ level }) => level === "error").length;
  const warnings = result.diagnostics.filter(({ level }) => level === "warning").length;
  statusProblems.replaceChildren(
    ...(errors || warnings
      ? [errors > 0 && element("span", { class: "errors" }, String(errors)),
        warnings > 0 && element("span", { class: "warnings" }, String(warnings))]
      : [element("span", { class: "no-problems" }, "No problems")]).filter((child) => child !== false),
  );
  const runnables = findRunnables(result.symbols);
  showRunnables(editor, runnables);
  showStatus();
  showRunButton();
  if (resultView !== "output" && errors === 0) refreshListing();
}

function onChange(): void {
  save();
  if (location.pathname !== "/" || location.search) history.replaceState(null, "", "/");
}

statusProblems.onclick = () => {
  const { head } = editor.state.selection.main;
  const places = (analysis?.diagnostics ?? []).filter(({ range }) => range)
    .sort((a, b) => a.range!.from - b.range!.from);
  const next = places.find(({ range }) => range!.from > head) ?? places[0];
  if (next) goTo(next);
};

// -- Running --

function defaultAction(): "run" | "test" {
  // (Until it is analyzed, there is no telling.)
  if (!analysis) return preferred;
  const { symbols } = analysis;
  const hasMain = symbols.some(({ name, depth, kind }) => name === "main" && depth === 0 && kind === "function");
  const hasTests = symbols.some(({ isTest }) => isTest);
  return hasTests && (!hasMain || preferred === "test") ? "test" : "run";
}

function showRunButton(): void {
  document.body.classList.toggle("is-running", connection !== undefined);
  find("run-label").textContent = connection ? "Stop" : defaultAction() === "test" ? "Test" : "Run";
  find("run").title = connection ? "Stop the program" : `${defaultAction() === "test" ? "Run the tests" : "Run"} (${MOD}Enter)`;
}

function showProfile(): void {
  find("profile").textContent = PROFILES.find(({ id }) => id === settings.profile)!.name;
}

/** Like a shell does it, but only with quotes */
function splitArguments(text: string): string[] {
  return [...text.matchAll(/(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/g)]
    .map(([, double, single, plain]) => double?.replace(/\\(.)/g, "$1") ?? single ?? plain);
}

function jobFor(action: Action): Job {
  const { opt, debug } = PROFILES.find(({ id }) => id === settings.profile)!;
  return {
    source: editor.state.doc.toString(), action, opt, debug,
    args: action === "run" ? splitArguments(settings.args) : [],
  };
}

function start(action: Action, test?: string): void {
  if (action === "asm" || action === "llvm-ir") {
    show(action);
    return;
  }
  connection?.abandon();
  const job = jobFor(action);
  if (config && new TextEncoder().encode(job.source).length > config.max_source) {
    toast(`The program is too long. The limit is ${config.max_source / 1024} KiB.`);
    return;
  }
  if (test) job.args = ["--filter", test];
  else if (action !== "check") preferred = action;
  show("output");
  output.start();
  if (action === "test" && !test) clearTestResults(editor);
  progress.textContent = "Connecting…";

  let hasExited = false;
  const own: Connection = new Connection(job, output.terminal.size, {
    onQueue: (position) => (progress.textContent = position > 1 ? `Waiting, ${position} ahead…` : "Waiting for a free runner…"),
    onStage: (stage) => {
      progress.textContent = stage === "compile" ? "Compiling…" : "Running…";
      // (On a phone, the keyboard would cover what the program has to say.)
      if (stage === "run" && isWide.matches) output.terminal.focus();
    },
    onCompiled: (outcome) => {
      const diagnostics = output.showCompiled(job.source, outcome, action === "check");
      if (analyzer.isBroken) showDiagnostics(editor, diagnostics, 0);
      if (outcome.code !== 0) hasExited = true;
    },
    onArtifact: () => {},
    onOutput: (data) => output.write(data),
    onExited: (outcome) => {
      hasExited = true;
      output.showExited(outcome);
    },
    onEnd: (result, error) => {
      if (error) output.end(false, error);
      else if (!hasExited && action !== "check") output.end(false, "Stopped");
      if (own !== connection) return;
      if (!error) lastResult = result;
      connection = undefined;
      progress.textContent = "";
      showRunButton();
      if (document.activeElement?.closest("#terminal")) editor.focus();
    },
  });
  connection = own;
  showRunButton();
}

find("run").onclick = () => {
  if (connection) connection.stop();
  else start(defaultAction());
};

find("run-menu").onclick = () => {
  const input = element("input", {
    value: settings.args, placeholder: "none", spellcheck: false,
    oninput: () => change({ args: input.value }),
    attributes: { autocapitalize: "off", "aria-label": "Arguments" },
  });
  showMenu(find("run-menu"), [
    { name: "Run", detail: "the program", shortcut: `${MOD}Enter`, action: () => start("run") },
    { name: "Test", detail: "all functions with #[test]", shortcut: `${MOD}Shift+Enter`, action: () => start("test") },
    { name: "Check", detail: "everything, also what is not used", action: () => start("check") },
    "separator",
    { name: "Assembly", detail: "what the processor gets", action: () => show("asm") },
    { name: "LLVM IR", detail: "what the optimizer gets", action: () => show("llvm-ir") },
    "separator",
    ...(isNarrow.matches ? [{ name: "How it is compiled" }, ...profileItems(), "separator" as const] : []),
    element("label", { class: "menu-field" }, "Arguments", input),
  ]);
};

const profileItems = () => PROFILES.map(({ id, name, detail }) => ({
  name, detail, isChecked: id === settings.profile, action: () => setProfile(id),
}));

find("profile").onclick = () => showMenu(find("profile"), profileItems());

function setProfile(profile: typeof settings.profile): void {
  change({ profile });
  showProfile();
  if (view !== "output" && resultView !== "output") void updateListing();
}

// -- Listings --

let listed = "";
let listingConnection: Connection | undefined;

function updateListing(): void {
  if (resultView === "output") return;
  const kind = resultView;
  const job: Job = { ...jobFor(kind), library: settings.library };
  const key = JSON.stringify(job);
  if (key === listed) return;
  listed = key;
  listingConnection?.abandon();
  find("listing").classList.add("is-outdated");
  progress.textContent = "Compiling…";

  const own: Connection = new Connection(job, { rows: 24, cols: 80 }, {
    onQueue: () => (progress.textContent = "Waiting for a free runner…"),
    onStage: () => {},
    onCompiled: (outcome) => {
      if (outcome.code === 0) return;
      const error = analysis?.diagnostics.find(({ level }) => level === "error");
      const place = error?.range ? ` In line ${error.line}: ${error.message}` : "";
      listing.say(`The program does not compile, so there is nothing new to see.${place}`);
    },
    onArtifact: (artifact) => {
      listing.show(artifact);
      find("listing").classList.remove("is-outdated");
      if (resultView === "output") listing.hide();
    },
    onOutput: () => {},
    onExited: () => {},
    onEnd: (_result, error) => {
      if (error) {
        listing.say(error);
        listed = "";
      }
      if (own === listingConnection) listingConnection = undefined;
      if (!connection) progress.textContent = "";
    },
  });
  listingConnection = own;
}

const refreshListing = debounce(900, updateListing);

find("listing-tools").append(element("label", {}, element("input", {
  type: "checkbox", checked: settings.library,
  onchange: ({ target }) => {
    change({ library: (target as HTMLInputElement).checked });
    updateListing();
  },
}), "Show the standard library's functions too"));

// -- Examples --

async function openExample(example: Example): Promise<void> {
  const source = await loadExample(example.id);
  library.close();
  const before = editor.state.doc.toString();
  setText(editor, source, "input.example");
  history.replaceState(null, "", example.id === "hello" ? "/" : `/?example=${example.id}`);
  setProfile(example.profile ?? "debug");
  preferred = example.action === "test" ? "test" : "run";
  const isWorthKeeping = before.trim() !== "" && before !== source && !(await isExample(before));
  if (isWorthKeeping) toast(`This is “${example.name}” now.`, { name: "Undo", run: () => undo(editor) });
  if (example.action === "asm") show("asm");
  else show(isWide.matches ? "output" : "code");
}

async function isExample(source: string): Promise<boolean> {
  const all = await Promise.all(EXAMPLES.flatMap(({ examples }) => examples).map(({ id }) => loadExample(id).catch(() => "")));
  return all.includes(source);
}

find("examples").onclick = () => {
  const dialog = showDialog("Examples", "examples", ...EXAMPLES.map(({ name, examples }) => element(
    "section", {}, element("h3", {}, name),
    element("div", { class: "cards" }, ...examples.map((example) => element("button", {
      class: "card",
      onclick: () => {
        dialog.close();
        void openExample(example);
      },
    }, element("strong", {}, example.name), element("span", {}, example.detail)))),
  )));
};

find("brand").onclick = (event) => {
  event.preventDefault();
  void openExample(findExample("hello")!);
};

// -- Sharing --

find("share").onclick = () => {
  const source = editor.state.doc.toString();
  const result = lastResult?.job.source === source ? lastResult : undefined;
  const link = element("input", { readOnly: true, onfocus: () => link.select(), attributes: { "aria-label": "Link" } });
  const message = element("p", { class: "share-message" });
  const withOutput = element("input", { type: "checkbox", checked: result !== undefined, disabled: !result });
  const copyButton = element("button", {
    class: "primary",
    onclick: async () => {
      if (await copy(link.value)) message.textContent = "Copied.";
      else link.select();
    },
  }, "Copy");

  const make = async () => {
    link.value = "";
    link.placeholder = "Making a link…";
    copyButton.disabled = true;
    try {
      if (config && !config.sharing) {
        link.value = `${location.origin}/?q=${encodeURIComponent(source)}`;
        message.textContent = "The link has all of the program in it, so it is as long as that.";
      } else {
        link.value = await share(result && withOutput.checked ? result.job : jobFor("run"), withOutput.checked ? result : undefined);
        history.replaceState(null, "", new URL(link.value).pathname);
        message.textContent = (await copy(link.value)) ? "Copied. Anybody who has the link can see it." : "Anybody who has the link can see it.";
      }
      copyButton.disabled = false;
    } catch (error) {
      link.placeholder = "";
      message.textContent = (error as Error).message;
    }
  };
  withOutput.onchange = () => void make();
  showDialog(
    "Share this program", "share",
    element("div", { class: "share-link" }, link, copyButton),
    message,
    config?.sharing === false ? "" : element(
      "label", { title: result ? "" : "Run it first" }, withOutput,
      result ? "With what it did when it was run" : "With its output (which takes running it first)",
    ),
  );
  void make();
};

async function openShare(id: string): Promise<void> {
  const shared = await getShare(id);
  setText(editor, shared.source);
  // (This is not a change of the reader's.)
  save.cancel();
  history.replaceState(null, "", `/s/${id}`);
  preferred = shared.action === "test" ? "test" : "run";
  change({ profile: profileOf(shared), args: shared.action === "run" ? (shared.args ?? []).map(quote).join(" ") : settings.args });
  showProfile();
  if (shared.result) {
    const result: Result = {
      job: shared, compiled: shared.result.compiled, exited: shared.result.exited || undefined,
      output: decodeBase64(shared.result.output),
    };
    output.replay(result);
  }
}

const quote = (argument: string) => (/^[^\s"'\\]+$/.test(argument) ? argument : `"${argument.replace(/["\\]/g, "\\$&")}"`);

// -- Everything else --

find("more").onclick = () => showMenu(find("more"), [
  { name: "Theme" },
  ...(["system", "light", "dark"] as const).map((theme) => ({
    name: { system: "Like the system", light: "Light", dark: "Dark" }[theme],
    isChecked: settings.theme === theme,
    action: () => {
      change({ theme });
      applyTheme();
    },
  })),
  "separator" as const,
  {
    name: "Show the types of variables", isChecked: settings.typeHints,
    action: () => {
      change({ typeHints: !settings.typeHints });
      editor.dispatch({
        effects: typeHints.reconfigure(EditorView.editorAttributes.of({ class: settings.typeHints ? "" : "no-type-hints" })),
      });
    },
  },
  "separator" as const,
  { name: "Keyboard shortcuts", action: showShortcuts },
  { name: "Documentation", href: "https://docs.alumina-lang.net/" },
  { name: "Alumina on GitHub", href: "https://github.com/alumina-lang/alumina" },
]);

function showShortcuts(): void {
  const rows: [string, string][] = [
    [`${MOD}Enter`, "Run the program, or its tests if that is what you last did"],
    [`${MOD}Shift+Enter`, "Run the tests"],
    ["Ctrl+Space", "Suggest something"],
    ["F12", `Go to the definition (or ${isMac ? "⌘" : "Ctrl"}-click), also in the standard library`],
    ["F2", "Rename a variable, function or type"],
    ["F8", "Go to the next problem"],
    [`${MOD}F`, "Search and replace"],
    [`${MOD}/`, "Turn lines into comments"],
    [`${isMac ? "⌥" : "Alt+"}↑ / ↓`, "Move lines"],
  ];
  showDialog("Keyboard shortcuts", "shortcuts", element("dl", {}, ...rows.flatMap(([key, what]) => [
    element("dt", {}, element("kbd", {}, key)), element("dd", {}, what),
  ])));
}

for (const button of document.querySelectorAll<HTMLElement>("[data-view][role=tab]")) {
  button.onclick = () => show(button.dataset.view as View);
}

const divider = find("divider");
function setSplit(split: number): void {
  change({ split: Math.min(0.85, Math.max(0.15, split)) });
  document.body.style.setProperty("--split", String(settings.split));
}
divider.onpointerdown = (event) => {
  divider.setPointerCapture(event.pointerId);
  divider.onpointermove = ({ clientX }) => setSplit(clientX / innerWidth);
  divider.onpointerup = divider.onpointercancel = () => (divider.onpointermove = null);
};
divider.ondblclick = () => setSplit(0.55);
divider.onkeydown = ({ key }) => {
  if (key === "ArrowLeft") setSplit(settings.split - 0.02);
  if (key === "ArrowRight") setSplit(settings.split + 0.02);
};

document.addEventListener("keydown", (event) => {
  if (!(isMac ? event.metaKey : event.ctrlKey)) return;
  if (event.key === "s") {
    event.preventDefault();
    toast("Your program is always saved in this browser.", { name: "Share it", run: () => find("share").click() });
  } else if (event.key === "Enter" && !event.defaultPrevented) {
    event.preventDefault();
    start(event.shiftKey ? "test" : defaultAction());
  }
});

find("welcome").append(
  element("p", {}, "Press ", element("kbd", {}, `${MOD}Enter`), " or ", element("strong", {}, "Run"), " to see what it does."),
  element("p", {}, "Programs run on a small Linux machine of their own, without a network."),
);

async function openFirst(): Promise<void> {
  const parameters = new URLSearchParams(location.search);
  const code = parameters.get("q") ?? parameters.get("code");
  const example = findExample(parameters.get("example") ?? "");
  // (The playground before this one had links with ?code=.)
  const id = /^\/s\/(\w+)$/.exec(location.pathname)?.[1] ?? /^[0-9a-f]{16}$/.exec(parameters.get("code") ?? "")?.[0];
  if (id) {
    try {
      await openShare(id);
      return;
    } catch (error) {
      toast((error as Error).message);
      history.replaceState(null, "", "/");
    }
  }
  if (code !== null) {
    const { search } = location;
    setText(editor, code);
    save.cancel();
    history.replaceState(null, "", `/${search}`);
  } else if (example) await openExample(example);
  else {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem("program");
    } catch {}
    setText(editor, saved || (await loadExample("hello")));
  }
}

showProfile();
showRunButton();
setSplit(settings.split);
applyTheme();
show("code");
addKeys(editor);
followKeyboard();
void openFirst().then(() => {
  if (matchMedia("(hover: hover)").matches) editor.focus();
});
find("status-version").textContent = version.trim();
void getConfig().then((result) => {
  config = result;
}, () => toast("The server cannot be reached, so programs cannot be run."));
