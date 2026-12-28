import { element, find } from "./dom";

/** Show a modal dialog. */
export function showDialog(title: string, className: string, ...content: (Node | string)[]): HTMLDialogElement {
  const dialog = element(
    "dialog", { class: className, attributes: { "aria-label": title } },
    element("header", {}, element("h2", {}, title), element("button", {
      class: "quiet close", onclick: () => dialog.close(), attributes: { "aria-label": "Close" },
    }, "✕")),
    ...content,
  );
  dialog.onclick = (event) => {
    // The event target is only the dialog itself if the click was on the backdrop.
    if (event.target === dialog) dialog.close();
  };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

/** Show a temporary notification. */
export function toast(message: string, action?: { name: string; run(): void }): void {
  const result = element("div", { class: "toast" }, message);
  const close = () => result.remove();
  if (action) {
    result.append(element("button", { class: "quiet", onclick: () => (close(), action.run()) }, action.name));
  }
  find("toasts").replaceChildren(result);
  setTimeout(close, action ? 8000 : 4000);
}

export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
