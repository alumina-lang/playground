import { StateEffect, StateField, RangeSet, type Extension } from "@codemirror/state";
import { GutterMarker, gutter, type EditorView } from "@codemirror/view";
import type { Symbol } from "../analyzer/types";
import { element } from "../ui/dom";

/** Something that can be run on its own: the program, or one of its tests */
export interface Runnable {
  at: number;
  /** The path of the test, or none for `main` */
  test?: string;
  result?: boolean;
}

export function findRunnables(symbols: Symbol[]): Runnable[] {
  const runnables: Runnable[] = [];
  const path: string[] = [];
  for (const symbol of symbols) {
    path.length = symbol.depth;
    path.push(symbol.name);
    if (symbol.isTest) runnables.push({ at: symbol.from, test: ["main", ...path].join("::") });
    else if (symbol.kind === "function" && symbol.name === "main" && symbol.depth === 0) runnables.push({ at: symbol.from });
  }
  return runnables;
}

const setRunnables = StateEffect.define<Runnable[]>();
const setResult = StateEffect.define<{ test: string; isGood: boolean } | null>();

class RunMarker extends GutterMarker {
  constructor(readonly runnable: Runnable) {
    super();
  }

  override eq(other: RunMarker): boolean {
    return other.runnable.test === this.runnable.test && other.runnable.result === this.runnable.result;
  }

  override toDOM(): HTMLElement {
    const { test, result } = this.runnable;
    const state = result === undefined ? "" : result ? " passed" : " failed";
    return element("button", {
      class: `run-marker${state}`,
      title: test ? `Run this test${result === undefined ? "" : result ? " (passed)" : " (failed)"}` : "Run the program",
      tabIndex: -1,
    });
  }
}

const markers = StateField.define<RangeSet<RunMarker>>({
  create: () => RangeSet.empty,
  update(value, transaction) {
    value = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(setRunnables)) {
        const results = new Map<string, boolean | undefined>();
        for (const cursor = value.iter(); cursor.value; cursor.next()) {
          const { test, result } = cursor.value.runnable;
          if (test) results.set(test, result);
        }
        const { length } = transaction.newDoc;
        value = RangeSet.of(
          effect.value.filter(({ at }) => at <= length).map((runnable) =>
            new RunMarker({ ...runnable, result: runnable.test ? results.get(runnable.test) : undefined })
              .range(transaction.newDoc.lineAt(runnable.at).from)),
          true,
        );
      } else if (effect.is(setResult)) {
        const changed = [];
        for (const cursor = value.iter(); cursor.value; cursor.next()) {
          const { runnable } = cursor.value;
          const result = effect.value === null ? undefined
            : effect.value.test === runnable.test ? effect.value.isGood : runnable.result;
          changed.push(new RunMarker({ ...runnable, result }).range(cursor.from));
        }
        value = RangeSet.of(changed);
      }
    }
    return value;
  },
});

export function runGutter(onRun: (test?: string) => void): Extension {
  return [
    markers,
    gutter({
      class: "cm-run-gutter",
      markers: (view) => view.state.field(markers),
      initialSpacer: () => new RunMarker({ at: 0 }),
      domEventHandlers: {
        click(view, line) {
          let found: Runnable | undefined;
          view.state.field(markers).between(line.from, line.from, (_from, _to, marker) => void (found = marker.runnable));
          if (found) onRun(found.test);
          return Boolean(found);
        },
      },
    }),
  ];
}

export function showRunnables(view: EditorView, runnables: Runnable[]): void {
  view.dispatch({ effects: setRunnables.of(runnables) });
}

export function showTestResult(view: EditorView, test: string, isGood: boolean): void {
  view.dispatch({ effects: setResult.of({ test, isGood }) });
}

export function clearTestResults(view: EditorView): void {
  view.dispatch({ effects: setResult.of(null) });
}
