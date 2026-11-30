export type Tokens = { accessToken: string; refreshToken: string };

export const TOKENS_KEY = "auth.tokens";

const isTokens = (value: unknown): value is Tokens =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Tokens).accessToken === "string" &&
  typeof (value as Tokens).refreshToken === "string";

// Storage is read through `window` so the server render never touches it; a blocked or corrupted store reads as signed out.
export const readTokens = (): Tokens | null => {
  if (typeof window === "undefined") return null;
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(TOKENS_KEY) ?? "null");
    return isTokens(value) ? value : null;
  } catch {
    return null;
  }
};

export const writeTokens = ({ accessToken, refreshToken }: Tokens) =>
  window.localStorage.setItem(TOKENS_KEY, JSON.stringify({ accessToken, refreshToken }));

export const clearTokens = () => {
  try {
    window.localStorage.removeItem(TOKENS_KEY);
  } catch {
    return;
  }
};

export const onSignedOutElsewhere = (callback: () => void) => {
  const listener = (event: StorageEvent) => {
    const touchesTokens = event.key === TOKENS_KEY || event.key === null;
    if (touchesTokens && !readTokens()) callback();
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
};
