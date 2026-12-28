type Child = Node | string | null | undefined | false;

type Properties<T> = { [K in keyof Omit<T, "attributes" | "class">]?: T[K] | null } & {
  class?: string;
  data?: Record<string, string>;
  attributes?: Record<string, string>;
};

/** Create an element, e.g. `element("button", { onclick: run }, "Run")`. */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties: Properties<HTMLElementTagNameMap[K]> | Record<string, never> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const result = document.createElement(tag);
  const { class: className, data, attributes, ...others } = properties as Record<string, unknown>;
  if (className) result.className = className as string;
  Object.assign(result.dataset, data);
  for (const [name, value] of Object.entries((attributes ?? {}) as Record<string, string>)) result.setAttribute(name, value);
  Object.assign(result, others);
  result.append(...children.filter((child): child is Node | string => Boolean(child)));
  return result;
}

/** Get an element by its ID. Throws an error if it does not exist. */
export function find<T extends HTMLElement = HTMLElement>(id: string): T {
  const result = document.getElementById(id);
  if (!result) throw new Error(`there is no #${id}`);
  return result as T;
}

export function debounce(milliseconds: number, action: () => void): { (): void; cancel(): void } {
  let timer = 0;
  const result = () => {
    clearTimeout(timer);
    timer = window.setTimeout(action, milliseconds);
  };
  result.cancel = () => clearTimeout(timer);
  return result;
}
