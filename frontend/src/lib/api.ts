import type { SignInValues, SignUpValues } from "./schemas";
import { clearTokens, readTokens, writeTokens, type Tokens } from "./token-store";

export enum ApiPath {
  SignUp = "/api/auth/signup",
  SignIn = "/api/auth/signin",
  Refresh = "/api/auth/refresh",
  Logout = "/api/auth/logout",
  Me = "/api/users/me",
}

export enum HttpStatus {
  Ok = 200,
  NoContent = 204,
  BadRequest = 400,
  Unauthorized = 401,
  Conflict = 409,
  TooManyRequests = 429,
  BadGateway = 502,
}

enum HttpMethod {
  Get = "GET",
  Post = "POST",
}

const REFRESH_LOCK_NAME = "auth-refresh";

const SESSION_OVER_STATUSES = new Set<number>([HttpStatus.BadRequest, HttpStatus.Unauthorized]);

export type User = { id: string; email: string; name: string };

type AuthResponse = Tokens & { user: User };

type ErrorBody = { message?: string | string[] };

export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

const toApiError = async (response: Response) => {
  const body: ErrorBody | null = await response.json().catch(() => null);
  const message = Array.isArray(body?.message)
    ? body.message.join(". ")
    : (body?.message ?? response.statusText);
  return new ApiError(response.status, message);
};

const send = (path: ApiPath, method: HttpMethod, body?: object, accessToken?: string) =>
  fetch(path, {
    method,
    credentials: "omit",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

const parse = async <T>(response: Response) => {
  if (!response.ok) throw await toApiError(response);
  if (response.status === HttpStatus.NoContent) return undefined as T;
  return (await response.json()) as T;
};

const runExclusive = <T>(task: () => Promise<T>) =>
  typeof navigator !== "undefined" && navigator.locks
    ? navigator.locks.request(REFRESH_LOCK_NAME, task)
    : task();

const signedOut = () => new ApiError(HttpStatus.Unauthorized, "Not signed in");

const authenticate = async (path: ApiPath, body: object) => {
  const { user, ...tokens } = await parse<AuthResponse>(await send(path, HttpMethod.Post, body));
  writeTokens(tokens);
  return user;
};

const rotateTokens = async (staleAccessToken: string) => {
  const tokens = readTokens();
  if (!tokens) throw signedOut();
  // Another tab refreshed while this one waited for the lock: its tokens are already in storage.
  if (tokens.accessToken !== staleAccessToken) return;
  try {
    await authenticate(ApiPath.Refresh, { refreshToken: tokens.refreshToken });
  } catch (error) {
    if (!(error instanceof ApiError) || !SESSION_OVER_STATUSES.has(error.statusCode)) throw error;
    clearTokens();
    throw signedOut();
  }
};

let refreshInFlight: Promise<void> | null = null;

const refreshSession = (staleAccessToken: string) => {
  refreshInFlight ??= runExclusive(() => rotateTokens(staleAccessToken))
    .then(() => undefined)
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
};

const request = async <T>(path: ApiPath, method: HttpMethod) => {
  const tokens = readTokens();
  if (!tokens) throw signedOut();
  const response = await send(path, method, undefined, tokens.accessToken);
  if (response.status !== HttpStatus.Unauthorized) return parse<T>(response);
  await refreshSession(tokens.accessToken);
  return parse<T>(await send(path, method, undefined, readTokens()?.accessToken));
};

export const signUp = (body: SignUpValues) => authenticate(ApiPath.SignUp, body);

export const signIn = (body: SignInValues) => authenticate(ApiPath.SignIn, body);

export const logout = () =>
  runExclusive(async () => {
    const tokens = readTokens();
    if (tokens) {
      const response = await send(ApiPath.Logout, HttpMethod.Post, { refreshToken: tokens.refreshToken });
      if (!SESSION_OVER_STATUSES.has(response.status)) await parse<void>(response);
    }
    clearTokens();
  });

export const getMe = () => request<User>(ApiPath.Me, HttpMethod.Get);
