import { highlightCode } from "@lezer/highlight";
import { element } from "../ui/dom";
import { alumina, highlightStyle } from "./language";

/** Render highlighted code without creating an editor. */
export function renderCode(code: string, parent: HTMLElement): void {
  highlightCode(
    code,
    alumina.parser.parse(code),
    { style: (tags) => highlightStyle.style(tags) },
    (text, classes) => parent.append(classes ? element("span", { class: classes }, text) : text),
    () => parent.append("\n"),
  );
}

/** Render inline Markdown: code, links, and emphasis. */
export function renderInline(text: string, parent: HTMLElement): void {
  const pattern = /`([^`]+)`|\[([^\]]+)\](?:\((https?:\/\/[^)\s]+)\))?|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*/g;
  let end = 0;
  for (const match of text.matchAll(pattern)) {
    parent.append(text.slice(end, match.index));
    end = match.index + match[0].length;
    const [, code, linkText, link, strong, emphasis] = match;
    if (code) parent.append(element("code", {}, code));
    else if (link) {
      parent.append(element("a", { href: link, target: "_blank", rel: "noopener" }, linkText.replace(/`/g, "")));
    } else if (linkText) parent.append(element("code", {}, linkText.replace(/`/g, "")));
    else if (strong) parent.append(element("strong", {}, strong));
    else parent.append(element("em", {}, emphasis));
  }
  parent.append(text.slice(end));
}

/** Render the subset of Markdown that the standard library's documentation uses. */
export function renderMarkdown(text: string): HTMLElement {
  const result = element("div", { class: "markdown" });
  const lines = text.split("\n");
  let paragraph: string[] = [];
  let list: HTMLElement | undefined;

  const finish = () => {
    if (paragraph.length > 0) {
      const target = element("p");
      renderInline(paragraph.join(" "), target);
      result.append(target);
    }
    paragraph = [];
    list = undefined;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const heading = /^#+\s+(.*)/.exec(line);
    const item = /^\s*[-*]\s+(.*)/.exec(line);
    if (line.startsWith("```")) {
      finish();
      const code: string[] = [];
      while (++i < lines.length && !lines[i].startsWith("```")) {
        // Omit hidden lines (`# ...`), which are only needed to compile the example as a test.
        if (!/^#(?: |$)/.test(lines[i])) code.push(lines[i]);
      }
      const target = element("pre");
      renderCode(code.join("\n"), target);
      result.append(target);
    } else if (heading) {
      finish();
      result.append(element("h4", {}, heading[1]));
    } else if (item) {
      if (!list) {
        finish();
        list = element("ul");
        result.append(list);
      }
      const target = element("li");
      renderInline(item[1], target);
      list.append(target);
    } else if (line.trim() === "") finish();
    else if (list) {
      const last = list.lastElementChild as HTMLElement;
      last.append(" ");
      renderInline(line.trim(), last);
    } else paragraph.push(line.trim());
  }
  finish();
  return result;
}
