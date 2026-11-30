import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { config, proxy } from "./proxy";

const CSP_HEADER = "Content-Security-Policy";
const policyFor = (path: string) => proxy(new NextRequest(`http://localhost:3000${path}`)).headers.get(CSP_HEADER) ?? "";
const directive = (policy: string, name: string) => policy.split("; ").find((part) => part.startsWith(`${name} `)) ?? "";

describe("proxy", () => {
  it("only lets scripts with the request's nonce run", () => {
    const scripts = directive(policyFor("/signin"), "script-src");
    expect(scripts).toMatch(/^script-src 'self' 'nonce-[A-Za-z0-9+/=]{20,}' 'strict-dynamic'$/);
  });

  it("makes a new nonce for every request", () => {
    expect(policyFor("/")).not.toBe(policyFor("/"));
  });

  it.each([
    ["/", true],
    ["/signin", true],
    ["/a-page-that-does-not-exist", true],
    ["/apifoo", true],
    ["/favicon.icon", true],
    ["/api/users/me", false],
    ["/_next/static/chunks/main.js", false],
    ["/favicon.ico", false],
  ])("matcher covers %s: %s", (path, covered) => {
    const matcher = new RegExp(`^${config.matcher[0].source}$`);
    expect(matcher.test(path)).toBe(covered);
  });
});
