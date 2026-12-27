import { Compartment } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { createViewer, setText } from "./editor/editor";
import { assembly, llvmIr } from "./editor/language";
import { LineMap, linkable, showLinked, showTints } from "./editor/links";
import type { Artifact } from "./run/job";
import { element, find } from "./ui/dom";

/** Assembly and LLVM IR, next to the program that they are from */
export class Listing {
  private readonly view: EditorView;
  private readonly language = new Compartment();
  private readonly message = find("listing-message");
  private map = new LineMap([]);

  constructor(private readonly program: EditorView) {
    this.view = createViewer(find("listing-editor"), this.language.of(assembly), [
      linkable(
        (line) => this.link(line === null ? 0 : (this.map.lines[line - 1] ?? 0), false),
        (line) => {
          const from = this.map.lines[line - 1];
          if (from) showLinked(this.program, [from], true);
        },
      ),
    ]);
  }

  /** Mark what belongs to a line of the program. */
  link(line: number, scroll: boolean): void {
    showLinked(this.program, line ? [line] : []);
    showLinked(this.view, line ? this.map.linesFor(line) : [], scroll);
  }

  show(artifact: Artifact): void {
    this.message.hidden = true;
    const scroll = this.view.scrollDOM.scrollTop;
    setText(this.view, artifact.text.trimEnd());
    this.view.dispatch({ effects: this.language.reconfigure(artifact.kind === "asm" ? assembly : llvmIr) });
    this.map = new LineMap(artifact.lines);
    showTints(this.view, new Map(artifact.lines.flatMap((line, i) => (line ? [[i + 1, this.map.tints.get(line)!]] : []))));
    showTints(this.program, this.map.tints);
    this.view.scrollDOM.scrollTop = scroll;
    if (artifact.truncated) this.say("This is only the first part, as there is too much of it.");
  }

  say(...message: (string | Node)[]): void {
    this.message.replaceChildren(element("span", {}, ...message));
    this.message.hidden = false;
  }

  /** The listing is not there to be looked at any more, so neither are its colors. */
  hide(): void {
    showTints(this.program, new Map());
    showLinked(this.program, []);
  }

  clear(): void {
    setText(this.view, "");
    this.map = new LineMap([]);
    this.hide();
  }

  reapply(): void {
    showTints(this.program, this.map.tints);
  }
}
