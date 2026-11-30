import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, ApiPath, HttpStatus, getMe, logout, signIn, signUp } from "./api";
import { stubWindow } from "./test-storage";
import { writeTokens } from "./token-store";

enum LockEvent {
  Acquired = "lock acquired",
  RefreshSent = "refresh sent",
  Released = "lock released",
}

const user = { id: "1", email: "ada@example.com", name: "Ada" };
const tokens = { accessToken: "access-1", refreshToken: "refresh-1" };
const rotated = { accessToken: "access-2", refreshToken: "refresh-2" };

const json = (status: HttpStatus, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const session = (issued = rotated) => json(HttpStatus.Ok, { user, ...issued });
const noContent = () => new Response(null, { status: HttpStatus.NoContent });

type Responder = () => Response | Promise<Response>;

const stubFetch = (script: Partial<Record<ApiPath, Responder[]>>) => {
  const queues = new Map(Object.entries(script).map(([path, items]) => [path, [...items]]));
  const calls: string[] = [];
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const path = String(input);
    calls.push(path);
    const next = queues.get(path)?.shift();
    if (!next) throw new Error(`unexpected request to ${path}`);
    return next();
  });
  vi.stubGlobal("fetch", fetchMock);
  const initOf = (path: ApiPath, nth = 0) => fetchMock.mock.calls.filter(([input]) => input === path)[nth]?.[1];
  return { calls, fetchMock, initOf };
};

const countOf = (calls: string[], path: ApiPath) => calls.filter((call) => call === path).length;

let storage: ReturnType<typeof stubWindow>;

beforeEach(() => {
  vi.stubGlobal("navigator", {});
  storage = stubWindow(tokens);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("request basics", () => {
  it("sends the access token as a Bearer header, without cookies", async () => {
    const { initOf } = stubFetch({ [ApiPath.Me]: [() => json(HttpStatus.Ok, user)] });
    await expect(getMe()).resolves.toEqual(user);
    expect(initOf(ApiPath.Me)).toMatchObject({
      credentials: "omit",
      headers: { Authorization: `Bearer ${tokens.accessToken}` },
    });
  });

  it("answers 401 without a request when no tokens are stored", async () => {
    storage.items.clear();
    const { calls } = stubFetch({});
    await expect(getMe()).rejects.toMatchObject({ statusCode: HttpStatus.Unauthorized });
    expect(calls).toEqual([]);
  });

  it.each([
    ["sign-in", () => signIn({ email: "ada@example.com", password: "pw" }), ApiPath.SignIn],
    ["sign-up", () => signUp({ email: "ada@example.com", name: "Ada", password: "pw" }), ApiPath.SignUp],
  ])("stores the tokens from %s, returns the user and sends no old token", async (_label, call, path) => {
    const { initOf } = stubFetch({ [path]: [() => session()] });
    await expect(call()).resolves.toEqual(user);
    expect(storage.stored()).toEqual(rotated);
    expect(initOf(path)?.headers).toEqual({ "Content-Type": "application/json" });
  });

  it("sends JSON bodies", async () => {
    const { initOf } = stubFetch({ [ApiPath.SignIn]: [() => session()] });
    await signIn({ email: "ada@example.com", password: "pw" });
    expect(initOf(ApiPath.SignIn)?.body).toBe(JSON.stringify({ email: "ada@example.com", password: "pw" }));
  });

  it("joins array messages and keeps the status code", async () => {
    stubFetch({
      [ApiPath.SignUp]: [() => json(HttpStatus.BadRequest, { statusCode: HttpStatus.BadRequest, error: "Bad Request", message: ["a is bad", "b is bad"] })],
    });
    const error = await signUp({ email: "x", name: "y", password: "z" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ statusCode: HttpStatus.BadRequest, message: "a is bad. b is bad" });
  });

  it("keeps string messages and survives a non-JSON error body", async () => {
    stubFetch({
      [ApiPath.SignUp]: [
        () => json(HttpStatus.Conflict, { statusCode: HttpStatus.Conflict, error: "Conflict", message: "Email taken" }),
        () => new Response("<html>bad gateway</html>", { status: HttpStatus.BadGateway, statusText: "Bad Gateway" }),
      ],
    });
    const body = { email: "x", name: "y", password: "z" };
    await expect(signUp(body)).rejects.toMatchObject({ statusCode: HttpStatus.Conflict, message: "Email taken" });
    await expect(signUp(body)).rejects.toMatchObject({ statusCode: HttpStatus.BadGateway, message: "Bad Gateway" });
  });

  it("keeps the stored session when a sign-in attempt fails", async () => {
    stubFetch({ [ApiPath.SignIn]: [() => json(HttpStatus.Unauthorized, { message: "nope" })] });
    await expect(signIn({ email: "a@b.co", password: "pw" })).rejects.toMatchObject({ statusCode: HttpStatus.Unauthorized });
    expect(storage.stored()).toEqual(tokens);
  });
});

describe("logout", () => {
  it("revokes the session with the stored refresh token, then clears storage", async () => {
    const { initOf } = stubFetch({ [ApiPath.Logout]: [noContent] });
    await expect(logout()).resolves.toBeUndefined();
    expect(initOf(ApiPath.Logout)?.body).toBe(JSON.stringify({ refreshToken: tokens.refreshToken }));
    expect(storage.stored()).toBeNull();
  });

  it("keeps the tokens when the server could not be reached, so logout can be retried", async () => {
    stubFetch({ [ApiPath.Logout]: [() => json(HttpStatus.BadGateway, {})] });
    await expect(logout()).rejects.toMatchObject({ statusCode: HttpStatus.BadGateway });
    expect(storage.stored()).toEqual(tokens);
  });

  it("clears the tokens when the server rejects the stored refresh token as malformed", async () => {
    stubFetch({ [ApiPath.Logout]: [() => json(HttpStatus.BadRequest, { message: "refreshToken must be shorter" })] });
    await expect(logout()).resolves.toBeUndefined();
    expect(storage.stored()).toBeNull();
  });

  it("makes no request when already signed out", async () => {
    storage.items.clear();
    const { calls } = stubFetch({});
    await expect(logout()).resolves.toBeUndefined();
    expect(calls).toEqual([]);
  });
});

describe("refresh and retry", () => {
  it("refreshes on 401 with the stored refresh token, stores the new pair and retries once with it", async () => {
    const { calls, initOf } = stubFetch({
      [ApiPath.Me]: [() => json(HttpStatus.Unauthorized, {}), () => json(HttpStatus.Ok, user)],
      [ApiPath.Refresh]: [() => session()],
    });
    await expect(getMe()).resolves.toEqual(user);
    expect(calls).toEqual([ApiPath.Me, ApiPath.Refresh, ApiPath.Me]);
    expect(initOf(ApiPath.Refresh)?.body).toBe(JSON.stringify({ refreshToken: tokens.refreshToken }));
    expect(initOf(ApiPath.Refresh)?.headers).toEqual({ "Content-Type": "application/json" });
    expect(initOf(ApiPath.Me, 1)?.headers).toEqual({ Authorization: `Bearer ${rotated.accessToken}` });
    expect(storage.stored()).toEqual(rotated);
  });

  it.each([
    ["a rejected refresh token", HttpStatus.Unauthorized],
    ["a malformed refresh token", HttpStatus.BadRequest],
  ])("clears the tokens and does not retry after %s", async (_case, status) => {
    const { calls } = stubFetch({
      [ApiPath.Me]: [() => json(HttpStatus.Unauthorized, {})],
      [ApiPath.Refresh]: [() => json(status, { statusCode: status, message: "nope" })],
    });
    await expect(getMe()).rejects.toMatchObject({ statusCode: HttpStatus.Unauthorized });
    expect(calls).toEqual([ApiPath.Me, ApiPath.Refresh]);
    expect(storage.stored()).toBeNull();
  });

  it("keeps the tokens when the refresh request never reaches the server", async () => {
    const offline = new TypeError("Failed to fetch");
    stubFetch({
      [ApiPath.Me]: [() => json(HttpStatus.Unauthorized, {})],
      [ApiPath.Refresh]: [() => Promise.reject(offline)],
    });
    await expect(getMe()).rejects.toBe(offline);
    expect(storage.stored()).toEqual(tokens);
  });

  it.each([
    ["rate limited", HttpStatus.TooManyRequests],
    ["unreachable", HttpStatus.BadGateway],
  ])("keeps the tokens when the refresh is %s, then refreshes again on the next 401", async (_case, status) => {
    const { calls } = stubFetch({
      [ApiPath.Me]: [() => json(HttpStatus.Unauthorized, {}), () => json(HttpStatus.Unauthorized, {}), () => json(HttpStatus.Ok, user)],
      [ApiPath.Refresh]: [() => json(status, {}), () => session()],
    });
    await expect(getMe()).rejects.toMatchObject({ statusCode: status });
    expect(storage.stored()).toEqual(tokens);
    await expect(getMe()).resolves.toEqual(user);
    expect(countOf(calls, ApiPath.Refresh)).toBe(2);
  });

  it("retries only once when the retry also returns 401", async () => {
    const { calls } = stubFetch({
      [ApiPath.Me]: [() => json(HttpStatus.Unauthorized, {}), () => json(HttpStatus.Unauthorized, {})],
      [ApiPath.Refresh]: [() => session()],
    });
    await expect(getMe()).rejects.toMatchObject({ statusCode: HttpStatus.Unauthorized });
    expect(calls).toEqual([ApiPath.Me, ApiPath.Refresh, ApiPath.Me]);
  });

  it("shares one refresh between concurrent 401s", async () => {
    const { calls } = stubFetch({
      [ApiPath.Me]: [() => json(HttpStatus.Unauthorized, {}), () => json(HttpStatus.Unauthorized, {}), () => json(HttpStatus.Ok, user), () => json(HttpStatus.Ok, user)],
      [ApiPath.Refresh]: [() => session()],
    });
    await expect(Promise.all([getMe(), getMe()])).resolves.toEqual([user, user]);
    expect(countOf(calls, ApiPath.Refresh)).toBe(1);
    expect(countOf(calls, ApiPath.Me)).toBe(4);
  });

  it("starts a new refresh for a later 401 once the first has settled", async () => {
    const { calls, initOf } = stubFetch({
      [ApiPath.Me]: [() => json(HttpStatus.Unauthorized, {}), () => json(HttpStatus.Ok, user), () => json(HttpStatus.Unauthorized, {}), () => json(HttpStatus.Ok, user)],
      [ApiPath.Refresh]: [() => session(), () => session({ accessToken: "access-3", refreshToken: "refresh-3" })],
    });
    await getMe();
    await getMe();
    expect(countOf(calls, ApiPath.Refresh)).toBe(2);
    expect(initOf(ApiPath.Refresh, 1)?.body).toBe(JSON.stringify({ refreshToken: rotated.refreshToken }));
  });

  it.each([
    ["sign-in", () => signIn({ email: "a@b.co", password: "pw" }), ApiPath.SignIn],
    ["sign-up", () => signUp({ email: "a@b.co", name: "Ada", password: "pw" }), ApiPath.SignUp],
  ])("never refreshes after a 401 from %s", async (_label, call, path) => {
    const { calls } = stubFetch({ [path]: [() => json(HttpStatus.Unauthorized, { message: "nope" })] });
    await expect(call()).rejects.toMatchObject({ statusCode: HttpStatus.Unauthorized });
    expect(calls).toEqual([path]);
  });
});

describe("cross-tab serialisation", () => {
  it("runs the refresh inside a Web Lock", async () => {
    const order: LockEvent[] = [];
    const request = vi.fn(async (_name: string, task: () => Promise<unknown>) => {
      order.push(LockEvent.Acquired);
      const result = await task();
      order.push(LockEvent.Released);
      return result;
    });
    vi.stubGlobal("navigator", { locks: { request } });
    stubFetch({
      [ApiPath.Me]: [() => json(HttpStatus.Unauthorized, {}), () => json(HttpStatus.Ok, user)],
      [ApiPath.Refresh]: [
        () => {
          order.push(LockEvent.RefreshSent);
          return session();
        },
      ],
    });
    await getMe();
    expect(request).toHaveBeenCalledTimes(1);
    expect(order).toEqual([LockEvent.Acquired, LockEvent.RefreshSent, LockEvent.Released]);
  });

  const holdLock = () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const request = vi.fn(async (_name: string, task: () => Promise<unknown>) => {
      await held;
      return task();
    });
    vi.stubGlobal("navigator", { locks: { request } });
    return { request, release };
  };

  it("waits for a lock held elsewhere before sending the refresh", async () => {
    const { request, release } = holdLock();
    const { calls } = stubFetch({
      [ApiPath.Me]: [() => json(HttpStatus.Unauthorized, {}), () => json(HttpStatus.Ok, user)],
      [ApiPath.Refresh]: [() => session()],
    });
    const pending = getMe();
    await vi.waitFor(() => expect(request).toHaveBeenCalled());
    expect(calls).toEqual([ApiPath.Me]);
    release();
    await expect(pending).resolves.toEqual(user);
    expect(calls).toEqual([ApiPath.Me, ApiPath.Refresh, ApiPath.Me]);
  });

  it("skips its own refresh when another tab stored new tokens while it waited for the lock", async () => {
    const { request, release } = holdLock();
    const { calls, initOf } = stubFetch({
      [ApiPath.Me]: [() => json(HttpStatus.Unauthorized, {}), () => json(HttpStatus.Ok, user)],
    });
    const pending = getMe();
    await vi.waitFor(() => expect(request).toHaveBeenCalled());
    writeTokens(rotated);
    release();
    await expect(pending).resolves.toEqual(user);
    expect(calls).toEqual([ApiPath.Me, ApiPath.Me]);
    expect(initOf(ApiPath.Me, 1)?.headers).toEqual({ Authorization: `Bearer ${rotated.accessToken}` });
  });

  it("gives up without a refresh when another tab logged out while it waited for the lock", async () => {
    const { request, release } = holdLock();
    const { calls } = stubFetch({ [ApiPath.Me]: [() => json(HttpStatus.Unauthorized, {})] });
    const pending = getMe();
    await vi.waitFor(() => expect(request).toHaveBeenCalled());
    storage.items.clear();
    release();
    await expect(pending).rejects.toMatchObject({ statusCode: HttpStatus.Unauthorized });
    expect(calls).toEqual([ApiPath.Me]);
  });

  it("runs logout inside the same Web Lock", async () => {
    const request = vi.fn((name: string, task: () => Promise<unknown>) => task());
    vi.stubGlobal("navigator", { locks: { request } });
    stubFetch({ [ApiPath.Logout]: [noContent] });
    await logout();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toBe("auth-refresh");
  });

  it("falls back to the in-tab refresh when navigator is undefined", async () => {
    vi.stubGlobal("navigator", undefined);
    const { calls } = stubFetch({
      [ApiPath.Me]: [() => json(HttpStatus.Unauthorized, {}), () => json(HttpStatus.Ok, user)],
      [ApiPath.Refresh]: [() => session()],
    });
    await expect(getMe()).resolves.toEqual(user);
    expect(calls).toEqual([ApiPath.Me, ApiPath.Refresh, ApiPath.Me]);
  });
});
