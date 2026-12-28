import { closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit,
} from "@codemirror/language";
import { lintKeymap } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, Prec, type Extension } from "@codemirror/state";
import {
  EditorView, crosshairCursor, drawSelection, dropCursor, highlightActiveLine, highlightActiveLineGutter,
  highlightSpecialChars, keymap, lineNumbers, rectangularSelection,
} from "@codemirror/view";
import { alumina, folding, highlighting } from "./language";

const common: Extension = [
  lineNumbers(),
  highlightSpecialChars(),
  search({ top: true }),
  highlighting,
  EditorState.tabSize.of(4),
];

export const typeHints = new Compartment();

/** Create the main editor. */
export function createEditor(parent: HTMLElement, text: string, extensions: Extension): EditorView {
  return new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        common,
        extensions,
        alumina,
        folding,
        history(),
        foldGutter({ openText: "⌄", closedText: "›" }),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentUnit.of("    "),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        rectangularSelection(),
        crosshairCursor(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        highlightSelectionMatches({ minSelectionLength: 2 }),
        EditorView.contentAttributes.of({ "aria-label": "Code editor", autocapitalize: "off", autocorrect: "off", spellcheck: "false" }),
        // Use low precedence, so that extensions can override these key bindings.
        Prec.low(keymap.of([
          ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap,
          ...completionKeymap, ...lintKeymap, indentWithTab,
        ])),
      ],
    }),
  });
}

/** Create a read-only editor, for listings and library files. */
export function createViewer(parent: HTMLElement, language: Extension, extensions: Extension = []): EditorView {
  return new EditorView({
    parent,
    state: EditorState.create({
      extensions: [
        common,
        language,
        folding,
        EditorState.readOnly.of(true),
        // Assembly is indented with tabs.
        Prec.high(EditorState.tabSize.of(8)),
        // Keep the content focusable for keyboard navigation, but do not open the on-screen
        // keyboard.
        EditorView.contentAttributes.of({ inputmode: "none" }),
        highlightActiveLine(),
        highlightSelectionMatches(),
        keymap.of([...searchKeymap, ...defaultKeymap]),
        extensions,
      ],
    }),
  });
}

export function setText(view: EditorView, text: string, userEvent?: string): void {
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    selection: { anchor: 0 },
    effects: EditorView.scrollIntoView(0),
    userEvent,
  });
}
