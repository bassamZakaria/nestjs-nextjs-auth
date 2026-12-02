# Auth module

Sign up, sign in and a protected page. NestJS + MongoDB + Next.js, all TypeScript.

How AI was used to build it: [AI.md](AI.md).

> **This branch is a comparison variant.** It keeps the same `HttpOnly` cookies as [`main`](https://github.com/bassamZakaria/nestjs-nextjs-auth), the submitted version. The difference: the browser calls the API directly on its own address, allowed by CORS, instead of going through a Next.js rewrite. See [Calling the API directly](#calling-the-api-directly).

## Run it

Docker is used only so that one command starts everything: MongoDB, the API and the web app. Nothing else needs installing, and there is nothing to configure.

**You need:** Docker Desktop (or any Docker with Compose v2), running, and ports 3000 and 4000 free.

```bash
git clone https://github.com/bassamZakaria/nestjs-nextjs-auth.git
cd nestjs-nextjs-auth
docker compose up --build
```

1. The first run builds two images and takes a few minutes. Later runs start in seconds.
2. When the logs settle, open **http://localhost:3000**. Use `localhost`, not `127.0.0.1`: the API only allows that origin.
3. You land on the sign-in page. Choose **Create an account**, sign up (a password such as `Passw0rd!x` passes the rules), and you reach the protected page with a **Log out** button.
4. API docs (Swagger) are at http://localhost:4000/api/docs. The API is on its own port. "Try it out" works for `GET` only: Swagger's writes come from the API's own origin, which the `Origin` check rejects.

**Stop it:** press `Ctrl+C`, then `docker compose down`. Add `-v` to also delete the database.

### See the token refresh

The access token lasts 15 minutes. To watch it refresh silently after one minute instead, start with:

```bash
ACCESS_TOKEN_TTL_SECONDS=60 docker compose up --build
```

In PowerShell: `$env:ACCESS_TOKEN_TTL_SECONDS=60; docker compose up --build`.

Sign in, wait a minute, then reload the page with the browser's Network tab open. The calls go to `localhost:4000`. You will see `/api/users/me` answer 401, `/api/auth/refresh` answer 200, and `/api/users/me` repeat with 200, while the page stays signed in.

### If something goes wrong

- **"port is already allocated":** something else is using port 3000 or 4000. Stop it and run the command again.
- **"Could not load your account" or "Something went wrong":** the page was opened as `127.0.0.1:3000`, so the browser blocks the API calls (a CORS error in the console). Open `localhost:3000`.
- **"Too many requests":** the rate limiter. Sign-up allows 5 per minute; wait a minute.

## What's built

- [x] Sign-up form: email, name (3+ chars), strong password, validated live
- [x] Sign-in form
- [x] Protected page ("Welcome to the application.") with a logout button
- [x] NestJS API with MongoDB; the same validation enforced server-side
- [x] Protected endpoint: `GET /api/users/me`
- [x] Short-lived access token + rotating refresh token in `HttpOnly` cookies, with theft detection
- [x] Rate limiting, security headers, structured logging, global error handling
- [x] Swagger docs, 77 backend and 49 frontend tests, CI on GitHub Actions

## How it works

![Animated diagram: the access token expires and the browser refreshes it silently](docs/silent-refresh.svg)

**[Step through all 15 flows →](https://bassamzakaria.github.io/nestjs-nextjs-auth/)** Sign-up, sign-in, refresh, logout, a stolen token, CSRF, rate limiting and more, each with the code location. The walkthrough describes `main`, where the calls pass through Next.js. The flows are the same here; the browser just sends them straight to the API.

- **Access token:** a 15-minute JWT. The API verifies it without a database call.
- **Refresh token:** `sessionId.family.secret`. MongoDB stores only hashes. Each refresh swaps the secret; replaying an old one is treated as theft and ends the session.
- **Cookies:** both tokens are `HttpOnly` and `SameSite=Strict`, so page scripts never see them. A write that carries an `Origin` header must match the app's own.
- **CORS:** the web app and the API are on different origins, so the API names the web app's origin, and only that one, as allowed to read its answers and send cookies.
- **Sessions:** one per sign-in. Logout deletes it on the server; it also ends 7 days after sign-in.
- **Passwords:** argon2id. Sign-in gives the same error, in the same time, for a wrong password and an unknown email.

| Endpoint | Auth | Purpose |
|---|---|---|
| `POST /api/auth/signup` | public | Create the account and sign in |
| `POST /api/auth/signin` | public | Sign in |
| `POST /api/auth/refresh` | refresh cookie | Rotate the session's tokens |
| `POST /api/auth/logout` | refresh cookie | End the session |
| `GET /api/users/me` | access cookie | The signed-in user (protected) |

## Calling the API directly

On `main` the browser only ever talks to Next.js, which forwards `/api/*` to the API. To the browser there is one origin, so there is no CORS. This branch removes that rewrite: the page comes from `localhost:3000` and its code calls `localhost:4000`.

| | `main`: through the Next.js rewrite | This branch: direct, with CORS |
|---|---|---|
| The browser calls | `localhost:3000/api/...` | `localhost:4000/api/...` |
| Ports to publish | 3000 | 3000 and 4000 |
| CORS | Not needed | One allowed origin, with credentials |
| `fetch` credentials | `same-origin` | `include` |
| CSP `connect-src` | `'self'` | `'self'` plus the API's origin |
| API address | Fixed at build time (`API_URL`). Only the Next.js server uses it, so it can be an internal name. | Fixed at build time (`NEXT_PUBLIC_API_URL`). The browser uses it, so it must be reachable from the browser. |
| Extra requests | None | A preflight before each JSON `POST`, cached for 10 minutes |
| Rate limiting sees | The Next.js server's address for everyone | Each client's own address |

### What changed

1. **API:** `enableCors` with the exact `APP_ORIGIN`, `credentials: true`, `GET` and `POST` only ([`app.setup.ts`](backend/src/app.setup.ts)).
2. **Web app:** the client calls `NEXT_PUBLIC_API_URL` and sends `credentials: "include"` ([`api.ts`](frontend/src/lib/api.ts)). Without it the browser ignores `Set-Cookie` and sends no cookies.
3. **Web app:** `rewrites()` is gone and the CSP lets the page connect to the API's origin ([`next.config.ts`](frontend/next.config.ts)).
4. **Docker:** the API's port is published, and the web image is built with the address the browser uses, not the internal service name.

The cookies, the `Origin` check, the sessions and the forms are the same code as on `main`.

### Why the cookies still work

`SameSite=Strict` is about the *site*, not the origin. `localhost:3000` and `localhost:4000` are two origins on one site, and so are `app.example.com` and `api.example.com`. The browser therefore still sends the cookies.

### What CORS does and does not do

CORS is not a protection. It is a permission: it lets one other origin read the API's answers. It does not stop a simple request, such as a form post, from being sent; only requests that need a preflight, such as a JSON `POST`, are held back. The protection against a hostile website is still `SameSite=Strict` (its requests carry no cookies) and the `Origin` check (its writes get 403). A page on a sibling subdomain of the same site does send the cookies, so against it the `Origin` check is the only defence. The allowed origin is a fixed value, never `*` and never a copy of whatever the request sent, so no other website is given that permission.

### Limits of this version

- **The web app and the API must share a site.** On two unrelated domains the browser does not send `SameSite=Strict` cookies. The only way round is `SameSite=None`, which Safari blocks and Firefox partitions as third-party cookies, and which leaves the `Origin` check as the only CSRF defence.
- **`localhost` and `127.0.0.1` must not be mixed.** They are different sites.
- **Next.js cannot see the session in production.** The cookies belong to the API's host, so a server-side redirect in Next.js has nothing to read. On `localhost` it would appear to work, because cookies ignore the port.
- **The API must be reachable from the browser.** On `main` it can stay on a private network behind Next.js.

## Two ways to hold the tokens

The two token designs are on two branches:

- [`main`](https://github.com/bassamZakaria/nestjs-nextjs-auth/tree/main) keeps the tokens in `HttpOnly` cookies. **This is the submitted version.**
- [`feat/bearer-localstorage`](https://github.com/bassamZakaria/nestjs-nextjs-auth/tree/feat/bearer-localstorage) keeps them in `localStorage` and sends them as a Bearer header. It is a comparison variant.

A third branch, [`feat/cookies-cors`](https://github.com/bassamZakaria/nestjs-nextjs-auth/tree/feat/cookies-cors) (this one), holds the tokens like `main` and differs only in how the browser reaches the API: see [Calling the API directly](#calling-the-api-directly).

Both use the same sessions: a 15-minute access JWT and a single-use refresh token that rotates, with theft detection. Sign-up, validation, password hashing, rate limiting and logging are identical. The branches differ only in where the browser keeps the tokens and how it sends them.

| | `main`: `HttpOnly` cookies | `feat/bearer-localstorage`: Bearer + `localStorage` |
|---|---|---|
| Where the tokens live | The browser's cookie jar. Page scripts cannot read them. | `localStorage`. Any script on the page can read them. |
| How they are sent | By the browser, automatically | By the API client: a Bearer header, and the refresh token in a JSON body |
| Main risk | CSRF, because the browser attaches cookies on its own | XSS, because a script can copy the tokens |
| Defence | `SameSite=Strict` and an `Origin` check | Nonce-based CSP, no third-party scripts, short access token, refresh rotation with theft detection |
| If a script is injected anyway | It can act as the user while the page is open. It cannot take the tokens away. | It can copy both tokens and use them from another machine. |
| Fits | A browser app on the same site as its API | Also mobile apps, other domains and non-browser clients |
| Page rendering | Pages can be prerendered | Every page is rendered per request, for the CSP nonce |

### How `main` works (cookies)

1. Sign-up, sign-in and refresh answer with two `Set-Cookie` headers: the access token and the refresh token. Both are `HttpOnly`, `SameSite=Strict` and, in production, `Secure` with the `__Host-` prefix.
2. The browser stores them and attaches them to every `/api` call. The web app's code never sees a token.
3. Protected routes read the access cookie. Refresh and logout read the refresh cookie.
4. Because the browser sends cookies on its own, another website could try to make the browser call the API (CSRF). `SameSite=Strict` stops the browser sending the cookies from another site, and the API rejects a write whose `Origin` header is not the app's own.

### How `feat/bearer-localstorage` works

1. Sign-up, sign-in and refresh answer with `{ user, accessToken, refreshToken }` in the JSON body. No cookie is set.
2. The web app saves both tokens under one `localStorage` key.
3. Its API client adds `Authorization: Bearer <access token>` to protected calls, and sends the refresh token in the body of the refresh and logout calls.
4. After every refresh both stored tokens are replaced. Logout deletes the session on the server and clears the storage, which also signs out the other open tabs.
5. Nothing is sent automatically, so CSRF does not apply and the `Origin` check is removed. The risk moves to XSS: a script that runs on the page can read the tokens. That branch therefore replaces the CSP with a stricter one, where only scripts carrying a per-request nonce may run. Injected inline scripts and event handlers are blocked.

### Which one to use

For this task, a browser app with its own API on the same site, cookies are the safer choice: an injected script cannot take the tokens away. Bearer tokens are the right choice when the client is not a browser, sits on another domain, or the tokens come from a managed identity provider.

### What a stolen token is worth

- **Access token (either branch):** it works for at most 15 minutes, even after logout.
- **Refresh token (either branch):** it works until the real browser refreshes again. The second use of the same token is detected and ends the session for both. If the real browser never comes back, the thief can keep refreshing until the session's 7-day limit.
- **The difference:** on `main` a script cannot read either token, so stealing one needs access to the machine or the network. On `feat/bearer-localstorage` one successful script injection is enough.

### Try both

```bash
git switch main                       # cookies
docker compose up --build
```

```bash
docker compose down                   # stop the other version first
git switch feat/bearer-localstorage   # Bearer + localStorage
docker compose up --build
```

Log out before switching, or use a private window: the browser keeps `main`'s cookies for `localhost:3000` for up to 7 days.

After signing in, open the browser's DevTools, then **Application**. On `main` there are two `HttpOnly` cookies and Local Storage is empty. On `feat/bearer-localstorage` there are no cookies and Local Storage holds one `auth.tokens` entry.

[See the full code diff between the two versions](https://github.com/bassamZakaria/nestjs-nextjs-auth/compare/main...feat/bearer-localstorage).

## Run without Docker

**You need:** Node 22.22.3 or newer (with npm) and a MongoDB server.

**1. MongoDB.** Any of these works:
- a local install, running on its default port 27017;
- a free MongoDB Atlas cluster (copy its `mongodb+srv://...` connection string);
- MongoDB alone from Docker: `docker run -d -p 127.0.0.1:27017:27017 mongo:8`.

**2. The API**, in one terminal:

```bash
cd backend
cp .env.example .env        # Windows: copy .env.example .env
npm ci
npm run start:dev           # http://127.0.0.1:4000
```

Before starting it, edit `backend/.env`:
- `JWT_ACCESS_SECRET` is required and must be at least 32 characters. Generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"`.
- `MONGODB_URI` defaults to `mongodb://127.0.0.1:27017/auth`. Change it only if your MongoDB is elsewhere (for Atlas, paste the connection string).

If the API stops at boot with "Invalid environment", one of these values is missing or too short. Every setting is described in [`backend/.env.example`](backend/.env.example).

**3. The web app**, in a second terminal:

```bash
cd frontend
npm ci
npm run dev                 # http://localhost:3000
```

It needs no configuration: it calls the API at `http://localhost:4000`. If the API is elsewhere, set `NEXT_PUBLIC_API_URL` before `npm run dev` or `npm run build`. If the web app is not on `http://localhost:3000`, set `APP_ORIGIN` in `backend/.env` to match. Open **http://localhost:3000**.

**4. Tests and checks**, in either folder:

```bash
npm run lint && npm run typecheck && npm test && npm run build
```

The tests start their own in-memory MongoDB, so they need neither Docker nor a database. The backend's `npm ci` downloads that MongoDB binary once, so the first install is slower.

## Roadmap

**Next: passwordless login.** An email magic link or one-time code, reusing the same sessions and cookies.

- [ ] Email verification on sign-up
- [ ] Password reset
- [ ] Multi-factor authentication (TOTP / passkeys)
- [ ] "Sign out everywhere" and a list of active sessions

## Known limitations

- A copied access token keeps working after logout until it expires (at most 15 minutes).
- Sign-up reveals whether an email is taken (`409`). Email verification closes this.
- Rate-limit counters are in memory, so they are per instance and reset on restart. The API sees each client's own address, so the per-IP limits are per client; behind a load balancer, set `TRUST_PROXY_HOPS`. In the Docker setup every request arrives from Docker's gateway address, so there the per-IP limits are shared.
- The field rules are written twice, once in the API and once in the web app, and kept in sync by tests on each side. A monorepo workspace with a shared package was considered and left out: for two apps sharing about ten lines, the tooling would add more than it removes.
- The Docker setup is for local review: it runs over plain HTTP and makes a new JWT secret on every start. Production needs TLS in front of both the web app and the API, `NODE_ENV=production` and a fixed secret.
