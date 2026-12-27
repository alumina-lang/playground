import { redo, undo } from "@codemirror/commands";
import { startCompletion } from "@codemirror/autocomplete";
import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { element, find } from "./ui/dom";

// What takes several taps on the keyboards of phones. (`¦` is where the cursor goes.)
const KEYS = ["{¦}", "(¦)", "[¦]", "\"¦\"", ";", ":", "::", "&", "|", "<", ">", "=", "!", "_", "->", "=>", ".", "#[¦]", "/", "*", "+", "-"];

function insert(view: EditorView, key: string): void {
  const [before, after = ""] = key.split("¦");
  view.dispatch(view.state.changeByRange((range) => {
    const inside = view.state.sliceDoc(range.from, range.to);
    const from = range.from + before.length;
    return {
      changes: { from: range.from, to: range.to, insert: before + inside + after },
      range: EditorSelection.cursor(from + inside.length),
    };
  }), { userEvent: "input.type", scrollIntoView: true });
  if (key === "." || key === "::") startCompletion(view);
}

/** A row of keys above the keyboard of a touchscreen */
export function addKeys(view: EditorView): void {
  if (!matchMedia("(pointer: coarse)").matches) return;
  const bar = find("keys");
  const add = (name: string, label: string, run: () => void) => bar.append(element("button", {
    // (With a click, the editor would lose the focus and the keyboard would go away.)
    onpointerdown: (event) => event.preventDefault(),
    onclick: () => {
      run();
      view.focus();
    },
    attributes: { "aria-label": label },
  }, name));

  add("⇥", "Indent", () => insert(view, "    "));
  for (const key of KEYS) add(key.replace("¦", ""), key.replace("¦", ""), () => insert(view, key));
  add("↶", "Undo", () => undo(view));
  add("↷", "Redo", () => redo(view));

  const update = () => (bar.hidden = !view.hasFocus);
  view.contentDOM.addEventListener("focus", update);
  view.contentDOM.addEventListener("blur", update);
}

/** Safari does not make the page smaller for the keyboard. */
export function followKeyboard(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const update = () => {
    document.body.style.height = viewport.height < innerHeight - 1 ? `${viewport.height}px` : "";
    if (viewport.offsetTop > 0) scrollTo(0, 0);
  };
  viewport.addEventListener("resize", update);
}
