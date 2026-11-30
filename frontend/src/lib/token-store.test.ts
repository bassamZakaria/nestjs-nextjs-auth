import { afterEach, describe, expect, it, vi } from "vitest";
import { stubWindow } from "./test-storage";
import { TOKENS_KEY, clearTokens, onSignedOutElsewhere, readTokens, writeTokens } from "./token-store";

const tokens = { accessToken: "access-1", refreshToken: "refresh-1" };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readTokens", () => {
  it("returns what writeTokens stored, and nothing after clearTokens", () => {
    stubWindow();
    writeTokens(tokens);
    expect(readTokens()).toEqual(tokens);
    clearTokens();
    expect(readTokens()).toBeNull();
  });

  it("stores only the two tokens", () => {
    const { items } = stubWindow();
    writeTokens({ ...tokens, user: { id: "1" } } as typeof tokens);
    expect(JSON.parse(items.get(TOKENS_KEY) ?? "")).toEqual(tokens);
  });

  it("reads as signed out on the server, where there is no window", () => {
    expect(readTokens()).toBeNull();
  });

  it.each([
    ["broken JSON", "{not json"],
    ["a wrong shape", JSON.stringify({ accessToken: "a" })],
    ["non-string tokens", JSON.stringify({ accessToken: 1, refreshToken: {} })],
    ["a bare string", JSON.stringify("token")],
  ])("reads %s as signed out", (_case, raw) => {
    const { items } = stubWindow();
    items.set(TOKENS_KEY, raw);
    expect(readTokens()).toBeNull();
  });

  it("reads as signed out when the browser blocks storage", () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    expect(readTokens()).toBeNull();
    expect(() => clearTokens()).not.toThrow();
  });
});

describe("onSignedOutElsewhere", () => {
  it("fires when another tab removes the tokens or clears storage", () => {
    const { items, emitStorage } = stubWindow(tokens);
    const callback = vi.fn();
    onSignedOutElsewhere(callback);

    items.delete(TOKENS_KEY);
    emitStorage(TOKENS_KEY);
    emitStorage(null);

    expect(callback).toHaveBeenCalledTimes(2);
  });

  it("stays quiet when the tokens were only rotated, or another key changed", () => {
    const { items, emitStorage } = stubWindow(tokens);
    const callback = vi.fn();
    onSignedOutElsewhere(callback);

    emitStorage(TOKENS_KEY);
    items.delete(TOKENS_KEY);
    emitStorage("theme");

    expect(callback).not.toHaveBeenCalled();
  });

  it("stops listening after unsubscribing", () => {
    const { items, emitStorage } = stubWindow(tokens);
    const callback = vi.fn();
    onSignedOutElsewhere(callback)();

    items.delete(TOKENS_KEY);
    emitStorage(TOKENS_KEY);

    expect(callback).not.toHaveBeenCalled();
  });
});
