import { readDiagnostic, type RawDiagnostic } from "./diagnostics";
import { Text } from "./offsets";
import {
  KINDS, type Analysis, type Call, type Completion, type Definition, type Hover, type Range, type SourceFile,
} from "./types";

/** Exports of `src/analyzer/mod.alu` */
interface Exports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  analyzer_allocate(length: number): number;
  analyzer_start(files: number, length: number): void;
  analyzer_result_len(): number;
  analyzer_analyze(text: number, length: number): number;
  analyzer_complete(text: number, length: number, offset: number): number;
  analyzer_call(text: number, length: number, offset: number): number;
  analyzer_hover(offset: number): number;
  analyzer_definition(offset: number): number;
  analyzer_occurrences(offset: number): number;
  analyzer_documentation(file: number, start: number, end: number): number;
}

interface RawAnalysis {
  diagnostics: RawDiagnostic[];
  tokens: number[];
  symbols: { name: string; kind: number; start: number; end: number; depth: number; test: boolean }[];
  hints: { offset: number; type: string }[];
  import_offset: number;
}

const PAGE = 65536;

/**
 * The compiler frontend, running as WebAssembly
 *
 * The frontend cannot discard an analysis. Instead, the engine takes a snapshot of the module's
 * memory after loading the standard library, and restores it before each analysis, which takes
 * about a millisecond. This also makes it possible to recover from a crash.
 */
export class Engine {
  private exports!: Exports;
  private snapshot!: Uint8Array<ArrayBuffer>;
  /**
   * Identifies the analysis that the module's memory currently contains (operation and source
   * code), so that follow-up requests can reuse it
   */
  private state = "";
  private readonly files = new Map<string, string>();

  private constructor(private readonly module: WebAssembly.Module) {}

  static async create(module: WebAssembly.Module, sysroot: Uint8Array): Promise<Engine> {
    const engine = new Engine(module);
    await engine.instantiate();
    const exports = engine.exports;
    exports._initialize();
    exports.analyzer_start(engine.write(sysroot), sysroot.length);
    engine.snapshot = new Uint8Array(exports.memory.buffer).slice();

    const parts = new TextDecoder().decode(sysroot).split("\0");
    for (let i = 0; i + 1 < parts.length; i += 2) engine.files.set(parts[i], parts[i + 1]);
    return engine;
  }

  private async instantiate(): Promise<void> {
    this.exports = (await WebAssembly.instantiate(this.module, this.imports())).exports as unknown as Exports;
  }

  /**
   * The frontend does not perform any I/O, but the WASI libc it is linked with imports these
   * functions.
   */
  private imports(): WebAssembly.Imports {
    const functions: Record<string, (...args: number[]) => number> = {
      fd_write: (_fd, vectors, count, written) => {
        const view = new DataView(this.exports.memory.buffer);
        let message = "";
        let length = 0;
        for (let i = 0; i < count; i++) {
          const start = view.getUint32(vectors + i * 8, true);
          const size = view.getUint32(vectors + i * 8 + 4, true);
          message += new TextDecoder().decode(new Uint8Array(this.exports.memory.buffer, start, size));
          length += size;
        }
        view.setUint32(written, length, true);
        console.warn("analyzer:", message.trimEnd());
        return 0;
      },
      environ_sizes_get: (count, size) => {
        const view = new DataView(this.exports.memory.buffer);
        view.setUint32(count, 0, true);
        view.setUint32(size, 0, true);
        return 0;
      },
      environ_get: () => 0,
      // `EBADF`: there are no preopened directories.
      fd_prestat_get: () => 8,
      proc_exit: () => {
        throw new Error("the analyzer exited unexpectedly");
      },
    };
    const notSupported = 52;
    const imports: WebAssembly.Imports = {};
    for (const { module, name } of WebAssembly.Module.imports(this.module)) {
      (imports[module] ??= {})[name] = functions[name] ?? (() => notSupported);
    }
    return imports;
  }

  private write(bytes: Uint8Array): number {
    const pointer = this.exports.analyzer_allocate(bytes.length || 1);
    new Uint8Array(this.exports.memory.buffer).set(bytes, pointer);
    return pointer;
  }

  private read<T>(pointer: number): T {
    const bytes = new Uint8Array(this.exports.memory.buffer, pointer, this.exports.analyzer_result_len());
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  }

  private restore(): void {
    const memory = new Uint8Array(this.exports.memory.buffer);
    memory.set(this.snapshot);
    memory.fill(0, this.snapshot.length);
  }

  /**
   * Run `prepare` on a clean snapshot, or `ask` if the memory already contains the analysis
   * identified by `state`.
   */
  private async run<T>(state: string, prepare: () => T, ask?: () => T): Promise<T> {
    try {
      if (ask && this.state === state) return ask();
      this.state = "";
      this.restore();
      const result = prepare();
      this.state = state;
      return ask ? ask() : result;
    } catch (error) {
      // After a trap, the instance is unusable. Restoring its memory is not enough, because the
      // stack pointer is a global variable. Create a new instance instead.
      this.state = "";
      await this.instantiate();
      const missing = this.snapshot.length - this.exports.memory.buffer.byteLength;
      if (missing > 0) this.exports.memory.grow(Math.ceil(missing / PAGE));
      throw error;
    }
  }

  private rawAnalyze(text: Text): RawAnalysis {
    return this.read(this.exports.analyzer_analyze(this.write(text.bytes), text.bytes.length));
  }

  private about<T>(text: Text, ask: () => number): Promise<T> {
    return this.run<T>(
      `analyze ${text.text}`,
      () => this.rawAnalyze(text) as T,
      () => this.read<T>(ask()),
    );
  }

  async analyze(source: string): Promise<Analysis> {
    const text = new Text(source);
    const raw = await this.run(`analyze ${source}`, () => this.rawAnalyze(text));
    const tokens = [];
    for (let i = 0; i < raw.tokens.length; i += 4) {
      const [start, length, kind, flags] = raw.tokens.slice(i, i + 4);
      tokens.push({
        from: text.fromByte(start),
        to: text.fromByte(start + length),
        kind: KINDS[kind],
        isDeclaration: (flags & 1) !== 0,
        isLibrary: (flags & 2) !== 0,
      });
    }
    return {
      diagnostics: raw.diagnostics.map((diagnostic) => readDiagnostic(diagnostic, text)),
      tokens,
      symbols: raw.symbols.map((symbol) => ({
        name: symbol.name,
        kind: KINDS[symbol.kind],
        from: text.fromByte(symbol.start),
        to: text.fromByte(symbol.end),
        depth: symbol.depth,
        isTest: symbol.test,
      })),
      hints: raw.hints.map((hint) => ({ at: text.fromByte(hint.offset), type: hint.type })),
      importAt: text.fromByte(raw.import_offset),
    };
  }

  async hover(source: string, at: number): Promise<Hover | null> {
    const text = new Text(source);
    const raw = await this.about<
      { start: number; end: number; kind: number; code: string; path: string; documentation: string } | null
    >(text, () => this.exports.analyzer_hover(text.toByte(at)));
    return raw && {
      from: text.fromByte(raw.start),
      to: text.fromByte(raw.end),
      kind: KINDS[raw.kind],
      code: raw.code,
      path: raw.path,
      documentation: raw.documentation,
    };
  }

  async definition(source: string, at: number): Promise<Definition | null> {
    const text = new Text(source);
    const raw = await this.about<{ file: string; start: number; end: number } | null>(
      text, () => this.exports.analyzer_definition(text.toByte(at)),
    );
    if (!raw) return null;
    const contents = this.files.get(raw.file);
    const target = contents === undefined ? text : new Text(contents);
    return {
      file: contents === undefined ? undefined : raw.file,
      from: target.fromByte(raw.start),
      to: target.fromByte(raw.end),
    };
  }

  async occurrences(source: string, at: number): Promise<Range[]> {
    const text = new Text(source);
    const raw = await this.about<number[]>(text, () => this.exports.analyzer_occurrences(text.toByte(at)));
    const ranges = [];
    for (let i = 0; i < raw.length; i += 2) ranges.push({ from: text.fromByte(raw[i]), to: text.fromByte(raw[i + 1]) });
    return ranges;
  }

  private rawComplete(text: Text, at: number): (Omit<Completion, "kind"> & { kind: number })[] {
    return this.read(this.exports.analyzer_complete(this.write(text.bytes), text.bytes.length, text.toByte(at)));
  }

  async complete(source: string, at: number): Promise<Completion[]> {
    const text = new Text(source);
    const raw = await this.run(`complete ${at} ${source}`, () => this.rawComplete(text, at));
    return raw.map((completion) => ({ ...completion, kind: KINDS[completion.kind] }));
  }

  /** Get the documentation of a completion that was returned for this position. */
  documentation(source: string, at: number, place: [number, number, number]): Promise<string> {
    const text = new Text(source);
    return this.run<string>(
      `complete ${at} ${source}`,
      () => (this.rawComplete(text, at), ""),
      () => this.read(this.exports.analyzer_documentation(...place)),
    );
  }

  async call(source: string, at: number): Promise<Call | null> {
    const text = new Text(source);
    return this.run(`call ${at} ${source}`, () =>
      this.read<Call | null>(this.exports.analyzer_call(this.write(text.bytes), text.bytes.length, text.toByte(at))),
    );
  }

  source(path: string): SourceFile | null {
    const text = this.files.get(path);
    return text === undefined ? null : { path, text };
  }
}
