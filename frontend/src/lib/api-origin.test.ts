import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([
  [undefined, "http://localhost:4000"],
  ["https://api.example.com/", "https://api.example.com"],
  ["http://localhost:4100/api", "http://localhost:4100"],
])("reduces NEXT_PUBLIC_API_URL=%s to the origin %s", async (value, expected) => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", value);
  vi.resetModules();
  const { API_ORIGIN } = await import("./api-origin");
  expect(API_ORIGIN).toBe(expected);
});

it("rejects an address without a scheme instead of silently calling the web app", async () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "localhost:4000");
  vi.resetModules();
  await expect(import("./api-origin")).rejects.toThrow("NEXT_PUBLIC_API_URL must be an http(s) URL");
});
