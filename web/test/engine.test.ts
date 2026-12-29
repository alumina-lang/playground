import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";
import { Engine } from "../src/analyzer/engine";
import { findFixes } from "../src/editor/fixes";

const generated = (name: string) => readFileSync(new URL(`../src/generated/${name}`, import.meta.url));

let engine: Engine;

beforeAll(async () => {
  engine = await Engine.create(await WebAssembly.compile(generated("analyzer.wasm")), generated("sysroot.bin"));
});

/** Remove the `¦` marker from a text and return its position. */
function place(text: string): [string, number] {
  const at = text.indexOf("¦");
  return [text.slice(0, at) + text.slice(at + 1), at];
}

const names = async (text: string) => (await engine.complete(...place(text))).map(({ name }) => name);

describe("analyze", () => {
  test("an empty program", async () => {
    expect((await engine.analyze("")).diagnostics).toEqual([]);
  });

  test("a program that is fine", async () => {
    const source = `fn main() {\n    let greeting = "héllo 👋";\n    println!("{}", greeting);\n}\n`;
    const { diagnostics, hints, symbols, tokens } = await engine.analyze(source);
    expect(diagnostics).toEqual([]);
    expect(hints).toEqual([{ at: source.indexOf(" ="), type: "&[u8]" }]);
    expect(symbols).toMatchObject([{ name: "main", kind: "function", from: 0, depth: 0 }]);
    const used = tokens[tokens.length - 1];
    expect(source.slice(used.from, used.to)).toBe("greeting");
    expect(used.kind).toBe("variable");
  });

  test("an error after characters of several bytes", async () => {
    const source = `fn main() {\n    println!("héllo 👋"); nope();\n}\n`;
    const [error] = (await engine.analyze(source)).diagnostics;
    expect(error.level).toBe("error");
    expect(error.line).toBe(2);
    expect(source.slice(error.range!.from, error.range!.to)).toMatch(/^nope/);
  });

  test("a syntax error, with the rest still known", async () => {
    const { diagnostics, tokens } = await engine.analyze("fn broken( {\n}\n\nfn main() {\n    println!(\"\");\n}\n");
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message).toMatch(/syntax error/);
    expect(tokens.map(({ kind }) => kind)).toContain("macro");
  });

  test("a constant that takes forever", async () => {
    const source = "const fn f() -> i32 { loop {} }\nconst X: i32 = f();\nfn main() { println!(\"{}\", X); }\n";
    expect((await engine.analyze(source)).diagnostics.length).toBeGreaterThan(0);
  });
});

describe("names", () => {
  const source = `/// Twice as much
fn double(x: i32) -> i32 {
    x * 2
}

fn main() {
    let y = double(1);
    let v = std::string::StringBuf::new();
    v.push('a');
    println!("{} {}", double(y), v);
}
`;

  test("hover", async () => {
    expect(await engine.hover(source, source.indexOf("double(1)") + 2)).toMatchObject({
      kind: "function", code: "fn double(x: i32) -> i32", documentation: "Twice as much\n",
    });
    expect(await engine.hover(source, source.indexOf("push"))).toMatchObject({
      kind: "method", path: "std::string::StringBuf::push",
    });
    expect(await engine.hover(source, source.indexOf("* 2"))).toBeNull();
  });

  test("definition", async () => {
    expect(await engine.definition(source, source.indexOf("double(1)"))).toEqual({
      file: undefined, from: source.indexOf("double"), to: source.indexOf("double") + 6,
    });
    const { file, from, to } = (await engine.definition(source, source.indexOf("push")))!;
    expect(file).toBe("std/string/mod.alu");
    expect(engine.source(file!)!.text.slice(from, to)).toBe("push");
  });

  test("occurrences", async () => {
    const found = await engine.occurrences(source, source.indexOf("double(1)"));
    expect(found.map(({ from }) => from)).toEqual([
      source.indexOf("double("), source.indexOf("double(1)"), source.indexOf("double(y)"),
    ]);
  });
});

describe("completion", () => {
  test("members", async () => {
    const found = await names("struct P { x: i32 }\nimpl P {\n    fn norm(self: &P) -> i32 { self.x }\n}\nfn main() {\n    let p = P { x: 1 };\n    p.¦\n}\n");
    expect(found).toContain("x");
    expect(found).toContain("norm");
  });

  test("what comes after in the block does not matter", async () => {
    expect(await names("fn main() {\n    let s = std::string::StringBuf::new();\n    s.pu¦\n    let y = 1;\n}\n")).toContain("push");
  });

  test("local variables", async () => {
    const found = await names("fn main() {\n    let count = 1;\n    c¦\n    let later = 1;\n}\n");
    expect(found).toContain("count");
    expect(found).not.toContain("later");
  });

  test("what has to be imported", async () => {
    const [text, at] = place("fn main() {\n    HashM¦\n}\n");
    const completions = await engine.complete(text, at);
    const map = completions.find(({ name }) => name === "HashMap")!;
    expect(map.import).toBe("std::collections::HashMap");
    expect(await engine.documentation(text, at, map.place)).toMatch(/hash table/);
  });

  test("the function that is called", async () => {
    expect(await engine.call(...place("fn add(a: i32, b: i32) -> i32 { a + b }\nfn main() {\n    add(1, ¦\n}\n"))).toMatchObject({
      code: "fn add(a: i32, b: i32) -> i32", argument: 1,
    });
  });
});

test("after a crash, everything still works", async () => {
  // This offset is far outside of the module's memory and causes a trap.
  await expect(engine.documentation("fn main() {}", 0, [0, 4_000_000_000, 4_000_000_001])).rejects.toThrow();
  expect((await engine.analyze("fn main() {}")).symbols).toHaveLength(1);
});

describe("quick fixes", () => {
  /** Apply the only quick fix of the first diagnostic that contains `text`. Returns undefined if it has none. */
  async function fix(source: string, text: string): Promise<string | undefined> {
    const diagnostic = (await engine.analyze(source)).diagnostics.find(({ message }) => message.includes(text));
    const fixes = findFixes(source, diagnostic!, 0);
    expect(fixes.length).toBeLessThanOrEqual(1);
    if (!fixes.length) return undefined;
    const [{ from, to, insert }] = fixes[0].changes;
    return source.slice(0, from) + insert + source.slice(to);
  }

  test("import a name", async () => {
    const source = "fn main() { let _ = Vector::new::<i32>(); }";
    expect(await fix(source, "Vector")).toBe(`use std::collections::Vector;\n\n${source}`);
  });

  test("do not add an import that the hint says to remove", async () => {
    const body = "Result::ok(Option::some(1)?)";
    const source = `use std::option::try;\nfn f() -> Result<i32, i32> { ${body} }\nfn main() { let _ = f(); }`;
    expect(await fix(source, "type hint required")).toBeUndefined();
  });

  test("correct a misspelled name", async () => {
    expect(await fix("fn main() { let count = 1; let _ = coutn; }", "coutn")).toBe("fn main() { let count = 1; let _ = count; }");
    expect(await fix("fn main() { printn!(\"a\"); }", "printn")).toBe("fn main() { print!(\"a\"); }");
  });

  test("rename an unused variable", async () => {
    expect(await fix("fn main() { let foo = 1; }", "unused")).toBe("fn main() { let _foo = 1; }");
  });
});
