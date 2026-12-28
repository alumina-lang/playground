import { redo, undo } from "@codemirror/commands";
import { startCompletion } from "@codemirror/autocomplete";
import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { element, find } from "./ui/dom";

// Characters that are cumbersome to type on on-screen keyboards. `¦` marks the cursor position.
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

/** Add a toolbar with these keys above the on-screen keyboard on touch devices. */
export function addKeys(view: EditorView): void {
  if (!matchMedia("(pointer: coarse)").matches) return;
  const bar = find("keys");
  const add = (name: string, label: string, run: () => void) => bar.append(element("button", {
    // Prevent the editor from losing focus, which would close the on-screen keyboard.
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

/** Resize the page when the on-screen keyboard opens. Safari only shrinks the visual viewport. */
export function followKeyboard(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const update = () => {
    document.body.style.height = viewport.height < innerHeight - 1 ? `${viewport.height}px` : "";
    if (viewport.offsetTop > 0) scrollTo(0, 0);
  };
  viewport.addEventListener("resize", update);
}
