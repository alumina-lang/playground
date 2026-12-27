import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { isDark, onThemeChange } from "../settings";

// (The colors of the syntax highlighting, where there is something similar)
const LIGHT: ITheme = {
  background: "#ffffff", foreground: "#333333", cursor: "#333333", cursorAccent: "#ffffff",
  selectionBackground: "#b9d3ee",
  black: "#333333", red: "#c4314b", green: "#1f7f45", yellow: "#8f6a00", blue: "#2267e9", magenta: "#af00db",
  cyan: "#1b7a92", white: "#8a8a8a", brightBlack: "#6b6b6b", brightRed: "#e64a4a", brightGreen: "#2a9d58",
  brightYellow: "#b58900", brightBlue: "#356da4", brightMagenta: "#c838e8", brightCyan: "#267f99", brightWhite: "#333333",
};

const DARK: ITheme = {
  background: "#1c1e20", foreground: "#d6d8da", cursor: "#d6d8da", cursorAccent: "#1c1e20",
  selectionBackground: "#38506a",
  black: "#1c1e20", red: "#f07178", green: "#7fc98f", yellow: "#e6c94a", blue: "#7aa9f7", magenta: "#cf8ef4",
  cyan: "#5cc3dc", white: "#d6d8da", brightBlack: "#868b90", brightRed: "#ff8b8b", brightGreen: "#9fe0ad",
  brightYellow: "#f3dc78", brightBlue: "#9cc2ff", brightMagenta: "#e0b0ff", brightCyan: "#86dcf0", brightWhite: "#ffffff",
};

export class Terminal {
  private readonly terminal: XTerm;
  private readonly fitting = new FitAddon();

  constructor(
    private readonly parent: HTMLElement,
    onInput: (text: string) => void,
    onResize: (rows: number, cols: number) => void,
    onPlace: (line: number, column: number) => void,
  ) {
    this.terminal = new XTerm({
      fontFamily: '"Source Code Pro", monospace',
      fontSize: 13,
      scrollback: 10000,
      cursorStyle: "bar",
      cursorInactiveStyle: "none",
      disableStdin: true,
      theme: isDark() ? DARK : LIGHT,
      minimumContrastRatio: 3,
    });
    this.terminal.loadAddon(this.fitting);
    this.terminal.onData(onInput);
    this.terminal.onResize(({ rows, cols }) => onResize(rows, cols));
    this.terminal.registerLinkProvider({
      // Places in the program, as in the message of a panic
      provideLinks: (y, callback) => {
        const text = this.terminal.buffer.active.getLine(y - 1)?.translateToString() ?? "";
        callback([...text.matchAll(/\bmain\.alu:(\d+):(\d+)/g)].map((match) => ({
          text: match[0],
          range: { start: { x: match.index + 1, y }, end: { x: match.index + match[0].length, y } },
          activate: () => onPlace(Number(match[1]), Number(match[2])),
        })));
      },
    });
    onThemeChange(() => (this.terminal.options.theme = isDark() ? DARK : LIGHT));
    new ResizeObserver(() => this.fit()).observe(parent);
  }

  private fit(): void {
    if (this.parent.offsetWidth > 0 && this.terminal.element) this.fitting.fit();
  }

  /** Get ready for something new. */
  start(): void {
    if (!this.terminal.element) this.terminal.open(this.parent);
    this.terminal.reset();
    this.fit();
    this.setActive(true);
  }

  setActive(isActive: boolean): void {
    this.terminal.options.disableStdin = !isActive;
    this.terminal.options.cursorInactiveStyle = isActive ? "outline" : "none";
    this.terminal.write(isActive ? "\x1b[?25h" : "\x1b[?25l");
  }

  get size(): { rows: number; cols: number } {
    return { rows: this.terminal.rows, cols: this.terminal.cols };
  }

  write(data: Uint8Array | string): void {
    this.terminal.write(data);
  }

  focus(): void {
    this.terminal.focus();
  }

  hasSelection(): boolean {
    return this.terminal.hasSelection();
  }
}
