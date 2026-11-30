import { vi } from "vitest";
import { TOKENS_KEY, type Tokens } from "./token-store";

type StorageListener = (event: StorageEvent) => void;

export const stubWindow = (initial?: Tokens) => {
  const items = new Map<string, string>();
  const listeners = new Set<StorageListener>();
  if (initial) items.set(TOKENS_KEY, JSON.stringify(initial));
  const localStorage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
  vi.stubGlobal("window", {
    localStorage,
    addEventListener: (_type: string, listener: StorageListener) => void listeners.add(listener),
    removeEventListener: (_type: string, listener: StorageListener) => void listeners.delete(listener),
  });
  return {
    items,
    stored: () => JSON.parse(items.get(TOKENS_KEY) ?? "null") as Tokens | null,
    emitStorage: (key: string | null) => listeners.forEach((listener) => listener({ key } as StorageEvent)),
  };
};
