import type { Diagnostic } from "./analyzer/types";
import { renderDiagnostic } from "./editor/intelligence";
import { describeOutcome, duration, readProblems, size, type Outcome, type Result } from "./run/job";
import { Terminal } from "./run/terminal";
import { element, find } from "./ui/dom";

const SIGABRT = 6;

/** Output pane: compiler diagnostics, terminal, and exit status */
export class Output {
  readonly terminal: Terminal;
  private readonly welcome = find("welcome");
  private readonly problems = find("problems");
  private readonly outcome = find("outcome");
  private readonly terminalElement = find("terminal");
  private readonly decoder = new TextDecoder();
  private compiled?: Outcome;
  /** Incomplete last line of the output, for detecting test results and panics */
  private text = "";
  /** Location of the last panic */
  private panic?: { line: number; column: number };

  constructor(
    private readonly onProblem: (diagnostic: Diagnostic) => void,
    private readonly onPlace: (line: number, column: number) => void,
    private readonly onTest: (name: string, isGood: boolean) => void,
    onInput: (text: string) => void,
    onResize: (rows: number, cols: number) => void,
  ) {
    this.terminal = new Terminal(this.terminalElement, onInput, onResize, onPlace);
  }

  /** Reset the pane for a new run. */
  start(): void {
    this.welcome.hidden = true;
    this.problems.replaceChildren();
    this.outcome.hidden = true;
    this.terminalElement.hidden = false;
    this.compiled = undefined;
    this.text = "";
    this.panic = undefined;
    this.terminal.start();
  }

  showCompiled(source: string, outcome: Outcome, isOnlyCheck: boolean): Diagnostic[] {
    this.compiled = outcome;
    const { diagnostics, other } = readProblems(source, outcome);
    const hasFailed = outcome.code !== 0 || outcome.reason !== null;
    this.showProblems(diagnostics, hasFailed || isOnlyCheck);
    if (other) this.problems.append(element("pre", { class: "compiler-output" }, other));
    if (hasFailed) {
      this.terminalElement.hidden = true;
      if (outcome.reason || outcome.signal !== null) this.end(false, `Compiler failed: ${describeOutcome(outcome).text}`);
      else {
        const errors = diagnostics.filter(({ level }) => level === "error").length;
        this.end(false, errors ? `Compilation failed (${errors} ${errors === 1 ? "error" : "errors"})` : "Compilation failed", duration(outcome.seconds));
      }
    } else if (isOnlyCheck) {
      this.terminalElement.hidden = true;
      this.end(true, diagnostics.length ? "Compiled with warnings" : "No problems", duration(outcome.seconds));
    }
    return diagnostics;
  }

  private showProblems(diagnostics: Diagnostic[], isOpen: boolean): void {
    if (diagnostics.length === 0) return;
    const list = element("ol", { class: "problem-list" });
    for (const diagnostic of diagnostics) {
      const button = element("button", {
        class: `problem problem-${diagnostic.level}`,
        disabled: !diagnostic.range,
        onclick: () => this.onProblem(diagnostic),
      }, element("span", { class: "problem-place" }, diagnostic.range ? `${diagnostic.line}:${diagnostic.column}` : diagnostic.place ?? ""),
      renderDiagnostic(diagnostic));
      list.append(element("li", {}, button));
    }
    if (isOpen) this.problems.append(list);
    else {
      const count = `${diagnostics.length} ${diagnostics.length === 1 ? "warning" : "warnings"}`;
      this.problems.append(element("details", {}, element("summary", {}, count), list));
    }
  }

  write(data: Uint8Array<ArrayBuffer>): void {
    this.terminal.write(data);
    // eslint-disable-next-line no-control-regex
    this.text = (this.text + this.decoder.decode(data, { stream: true })).replace(/\x1b\[[\d;]*m/g, "").slice(-8192);
    for (const [, name, result] of this.text.matchAll(/^test (\S+) \.\.\. (ok|FAILED)/gm)) this.onTest(name, result === "ok");
    for (const [, line, column] of this.text.matchAll(/panic at main\.alu:(\d+):(\d+)/g)) {
      this.panic = { line: Number(line), column: Number(column) };
    }
    // Keep only the current line, which may still be incomplete.
    this.text = this.text.slice(this.text.lastIndexOf("\n") + 1);
  }

  showExited(outcome: Outcome): void {
    const { isGood, text } = describeOutcome(outcome);
    const { panic } = this;
    const hasPanicked = outcome.reason === null && outcome.signal === SIGABRT && panic;
    this.end(
      isGood, hasPanicked ? "Panicked" : text,
      hasPanicked && element("button", {
        class: "link", onclick: () => this.onPlace(panic.line, panic.column),
      }, `line ${panic.line}`), `ran for ${duration(outcome.seconds)}`, outcome.memory > 0 && size(outcome.memory),
      this.compiled && `compiled in ${duration(this.compiled.seconds)}`,
    );
  }

  end(isGood: boolean, text: string, ...details: (string | HTMLElement | false | undefined)[]): void {
    this.terminal.setActive(false);
    this.outcome.hidden = false;
    this.outcome.className = isGood ? "good" : "bad";
    this.outcome.replaceChildren(
      element("strong", {}, text),
      ...details.filter((detail) => detail !== undefined && detail !== false).map((detail) => element("span", {}, detail)),
    );
  }

  /** Display a stored result from a share. */
  replay(result: Result): void {
    this.start();
    if (result.compiled) this.showCompiled(result.job.source, JSON.parse(result.compiled) as Outcome, result.job.action === "check");
    this.write(result.output);
    if (result.exited) this.showExited(JSON.parse(result.exited) as Outcome);
    this.terminal.setActive(false);
    this.outcome.append(element("span", { class: "recorded" }, "recorded output"));
  }
}
