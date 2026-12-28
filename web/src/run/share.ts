import type { Job, Result } from "./job";

export interface Config {
  sharing: boolean;
  max_source: number;
}

export interface Shared extends Job {
  result?: { compiled: string; exited: string; output: string; signature: string };
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, body === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(result.error ?? `Server returned HTTP ${response.status}.`);
  return result;
}

export const getConfig = () => request<Config>("/api/config");

export const getShare = (id: string) => request<Shared>(`/api/shares/${encodeURIComponent(id)}`);

export function encodeBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

/** Create a share and return its URL. */
export async function share(job: Job, result?: Result): Promise<string> {
  const body: Shared = { ...job };
  if (result?.compiled && result.signature) {
    body.result = {
      compiled: result.compiled,
      exited: result.exited ?? "",
      output: encodeBase64(result.output),
      signature: result.signature,
    };
  }
  const { id } = await request<{ id: string }>("/api/shares", body);
  return `${location.origin}/s/${id}`;
}
