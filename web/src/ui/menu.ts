import { element } from "./dom";

export interface MenuItem {
  name: string;
  detail?: string;
  shortcut?: string;
  isChecked?: boolean;
  /** Items without an action or a link are displayed as headings. */
  action?: () => void;
  href?: string;
}

let closeCurrent: (() => void) | undefined;

/** Show a menu below a button, or close it if it is already open. */
export function showMenu(button: HTMLElement, items: (MenuItem | "separator" | HTMLElement)[]): void {
  const wasOpen = button.getAttribute("aria-expanded") === "true";
  closeCurrent?.();
  if (wasOpen) return;

  const menu = element("div", { class: "menu", role: "menu" });
  for (const item of items) {
    if (item === "separator") menu.append(element("hr"));
    else if (item instanceof HTMLElement) menu.append(item);
    else if (!item.action && !item.href) menu.append(element("div", { class: "menu-heading" }, item.name));
    else {
      const content = [
        element("span", { class: "menu-check" }, item.isChecked ? "✓" : ""),
        element("span", { class: "menu-name" }, item.name, item.detail && element("small", {}, item.detail)),
        item.shortcut && element("kbd", {}, item.shortcut),
      ];
      menu.append(item.href
        ? element("a", { href: item.href, target: "_blank", rel: "noopener", role: "menuitem", onclick: () => close() }, ...content)
        : element("button", { role: "menuitem", onclick: () => (close(), item.action!()) }, ...content));
    }
  }
  document.body.append(menu);
  const { left, bottom, right } = button.getBoundingClientRect();
  const isLeft = left + menu.offsetWidth < innerWidth - 8;
  menu.style.left = `${Math.max(8, isLeft ? left : right - menu.offsetWidth)}px`;
  menu.style.top = `${bottom + 4}px`;
  menu.style.maxHeight = `${innerHeight - bottom - 16}px`;
  button.setAttribute("aria-expanded", "true");

  const onPointer = (event: PointerEvent) => {
    if (!menu.contains(event.target as Node) && !button.contains(event.target as Node)) close();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      close();
      button.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (event.target instanceof HTMLInputElement) return;
      const all = [...menu.querySelectorAll<HTMLElement>("[role=menuitem]")];
      const next = all.indexOf(document.activeElement as HTMLElement) + (event.key === "ArrowDown" ? 1 : -1);
      all[(next + all.length) % all.length]?.focus();
      event.preventDefault();
    }
  };
  const close = () => {
    menu.remove();
    button.removeAttribute("aria-expanded");
    document.removeEventListener("pointerdown", onPointer, true);
    document.removeEventListener("keydown", onKey, true);
    removeEventListener("resize", close);
    closeCurrent = undefined;
  };
  document.addEventListener("pointerdown", onPointer, true);
  document.addEventListener("keydown", onKey, true);
  addEventListener("resize", close);
  closeCurrent = close;
  if (matchMedia("(hover: hover)").matches) menu.querySelector<HTMLElement>("[role=menuitem]")?.focus();
}
