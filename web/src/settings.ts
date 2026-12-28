import type { Profile } from "./run/job";

export interface Settings {
  theme: "system" | "light" | "dark";
  profile: Profile;
  /** Whether to show inlay type hints */
  typeHints: boolean;
  /** Whether to include standard library functions in listings */
  library: boolean;
  /** Width of the editor as a fraction of the page, from 0 to 1 */
  split: number;
  /** Command-line arguments for the program */
  args: string;
}

const DEFAULTS: Settings = {
  theme: "system", profile: "debug", typeHints: true, library: false, split: 0.55, args: "",
};

function load(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem("settings") ?? "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}

export const settings = load();

export function change(changes: Partial<Settings>): void {
  Object.assign(settings, changes);
  // Local storage may be full or disabled. In that case, settings only apply to this session.
  try {
    localStorage.setItem("settings", JSON.stringify(settings));
  } catch {}
}

const isDarkSystem = matchMedia("(prefers-color-scheme: dark)");
const listeners: (() => void)[] = [];

export function isDark(): boolean {
  return settings.theme === "dark" || (settings.theme === "system" && isDarkSystem.matches);
}

export function applyTheme(): void {
  if (settings.theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = settings.theme;
  for (const listener of listeners) listener();
}

export function onThemeChange(listener: () => void): void {
  listeners.push(listener);
}

isDarkSystem.addEventListener("change", applyTheme);
