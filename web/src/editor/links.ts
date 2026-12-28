import { StateEffect, StateField, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";

/** Number of `.tint-*` classes in `styles/code.css` */
const TINTS = 8;

/** Maps source lines to listing lines, and assigns a color to each source line that has any */
export class LineMap {
  /** Color index for each source line */
  readonly tints = new Map<number, number>();
  private readonly listed = new Map<number, number[]>();

  /** `lines` contains the source line for each line of the listing, or 0 if there is none. */
  constructor(readonly lines: number[]) {
    lines.forEach((line, i) => {
      if (line === 0) return;
      const others = this.listed.get(line);
      if (others) others.push(i + 1);
      else this.listed.set(line, [i + 1]);
    });
    // Assign colors in order, so that neighboring lines have different colors.
    [...this.listed.keys()].sort((a, b) => a - b).forEach((line, i) => this.tints.set(line, i % TINTS));
  }

  /** Get the listing lines that were generated from a source line. */
  linesFor(line: number): number[] {
    return this.listed.get(line) ?? [];
  }
}

/** Color index for each line that has one */
const setTints = StateEffect.define<Map<number, number>>();
const setLinked = StateEffect.define<number[]>();

const tintMarks = Array.from({ length: TINTS }, (_, i) => Decoration.line({ class: `tint tint-${i}` }));
const linkedMark = Decoration.line({ class: "linked" });

const tints = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(setTints)) continue;
      const doc = transaction.newDoc;
      const ranges: Range<Decoration>[] = [];
      for (const [line, tint] of effect.value) if (line <= doc.lines) ranges.push(tintMarks[tint].range(doc.line(line).from));
      return Decoration.set(ranges, true);
    }
    return transaction.docChanged ? value.map(transaction.changes) : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const linked = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(setLinked)) continue;
      const doc = transaction.newDoc;
      return Decoration.set(
        effect.value.filter((line) => line <= doc.lines).map((line) => linkedMark.range(doc.line(line).from)), true,
      );
    }
    return transaction.docChanged ? Decoration.none : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * Extension that displays line colors and reports the line under the pointer, or null if there is
 * none.
 */
export function linkable(onLine: (line: number | null) => void, onClick?: (line: number) => void): Extension {
  let last: number | null = null;
  const tell = (line: number | null) => {
    if (line !== last) onLine((last = line));
  };
  const lineAt = (event: MouseEvent, view: EditorView) => {
    const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
    return at === null ? null : view.state.doc.lineAt(at).number;
  };
  return [
    tints,
    linked,
    EditorView.domEventHandlers({
      mousemove: (event, view) => tell(lineAt(event, view)),
      mouseleave: () => tell(null),
      click(event, view) {
        const line = lineAt(event, view);
        if (line !== null) onClick?.(line);
      },
    }),
  ];
}

export function showTints(view: EditorView, colors: Map<number, number>): void {
  view.dispatch({ effects: setTints.of(colors) });
}

export function showLinked(view: EditorView, lines: number[], scroll = false): void {
  const effects: StateEffect<unknown>[] = [setLinked.of(lines)];
  if (scroll && lines.length > 0 && lines[0] <= view.state.doc.lines) {
    effects.push(EditorView.scrollIntoView(view.state.doc.line(lines[0]).from, { y: "nearest", yMargin: 60 }));
  }
  view.dispatch({ effects });
}
