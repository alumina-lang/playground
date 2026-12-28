import type { EditorView } from "@codemirror/view";
import type { Analyzer } from "./analyzer/client";
import type { Definition } from "./analyzer/types";
import { createViewer, setText } from "./editor/editor";
import { reveal } from "./editor/intelligence";
import { alumina } from "./editor/language";
import { element, find } from "./ui/dom";

/** Displays files of the standard library in place of the program */
export class Library {
  private view?: EditorView;
  private path = "";
  private readonly files = find("files");

  constructor(private readonly analyzer: Analyzer, private readonly onClose: () => void) {
    find("viewer").addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !event.defaultPrevented) this.close();
    });
  }

  async open({ file, from, to }: Definition): Promise<void> {
    const source = await this.analyzer.ask("source", file!);
    if (!source) return;
    this.show(true);
    this.view ??= createViewer(find("viewer"), alumina);
    if (this.path !== source.path) setText(this.view, source.text);
    this.path = source.path;
    this.files.replaceChildren(
      element("button", { role: "tab", ariaSelected: "false", onclick: () => this.close() }, "main.alu"),
      element(
        "button", { role: "tab", ariaSelected: "true", title: "Close", onclick: () => this.close() },
        source.path, element("span", { class: "close" }, "✕"),
      ),
    );
    reveal(this.view, from, to);
  }

  private show(isOpen: boolean): void {
    this.files.hidden = !isOpen;
    find("viewer").hidden = !isOpen;
    find("editor").hidden = isOpen;
  }

  close(): void {
    if (this.files.hidden) return;
    this.show(false);
    this.onClose();
  }
}
