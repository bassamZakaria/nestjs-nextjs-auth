# Auth module

Sign up, sign in and a protected page. NestJS + MongoDB + Next.js, all TypeScript.

How AI was used to build it: [AI.md](AI.md).

> **This branch is a comparison variant.** It keeps the tokens in `localStorage` and sends them as a Bearer header. The submitted version is on [`main`](https://github.com/bassamZakaria/nestjs-nextjs-auth) and keeps them in `HttpOnly` cookies. Both are explained in [Two ways to hold the tokens](#two-ways-to-hold-the-tokens).

## Run it

Docker is used only so that one command starts everything: MongoDB, the API and the web app. Nothing else needs installing, and there is nothing to configure.

**You need:** Docker Desktop (or any Docker with Compose v2), running, and port 3000 free.

```bash
git clone https://github.com/bassamZakaria/nestjs-nextjs-auth.git
cd nestjs-nextjs-auth
docker compose up --build
```

1. The first run builds two images and takes a few minutes. Later runs start in seconds.
2. When the logs settle, open **http://localhost:3000**.
3. You land on the sign-in page. Choose **Create an account**, sign up (a password such as `Passw0rd!x` passes the rules), and you reach the protected page with a **Log out** button.
4. API docs (Swagger) are at http://localhost:3000/api/docs.

**Stop it:** press `Ctrl+C`, then `docker compose down`. Add `-v` to also delete the database.

### See the token refresh

The access token lasts 15 minutes. To watch it refresh silently after one minute instead, start with:

```bash
ACCESS_TOKEN_TTL_SECONDS=60 docker compose up --build
```

In PowerShell: `$env:ACCESS_TOKEN_TTL_SECONDS=60; docker compose up --build`.

Sign in, wait a minute, then reload the page with the browser's Network tab open. You will see `/api/users/me` answer 401, `/api/auth/refresh` answer 200, and `/api/users/me` repeat with 200, while the page stays signed in.

### If something goes wrong

- **"port is already allocated":** something else is using port 3000. Stop it and run the command again.
- **"Too many requests":** the rate limiter. Sign-up allows 5 per minute; wait a minute.

## What's built

- [x] Sign-up form: email, name (3+ chars), strong password, validated live
- [x] Sign-in form
- [x] Protected page ("Welcome to the application.") with a logout button
- [x] NestJS API with MongoDB; the same validation enforced server-side
- [x] Protected endpoint: `GET /api/users/me`
- [x] Short-lived access token + rotating refresh token, kept in `localStorage` and sent as a Bearer header, with theft detection
- [x] Nonce-based Content-Security-Policy, because page scripts can read the tokens
- [x] Rate limiting, security headers, structured logging, global error handling
- [x] Swagger docs, 76 backend and 77 frontend tests, CI on GitHub Actions

## How it works

![Animated diagram: the access token expires and the browser refreshes it silently](docs/silent-refresh.svg)

**[Step through all 15 flows →](https://bassamzakaria.github.io/nestjs-nextjs-auth/)** The diagram and the walkthrough describe the cookie version on `main`. The flows are the same on this branch; only the transport differs: the tokens travel in a header and in JSON bodies instead of cookies, and there is no CSRF flow because nothing is sent automatically.

- **Access token:** a 15-minute JWT, sent as `Authorization: Bearer`. The API verifies it without a database call.
- **Refresh token:** `sessionId.family.secret`, sent in the body of the refresh call. MongoDB stores only hashes. Each refresh swaps the secret; replaying an old one is treated as theft and ends the session.
- **Storage:** sign-up, sign-in and refresh return both tokens in the response body. The web app keeps them under one `localStorage` key and replaces both after every refresh. Nothing is stored in cookies.
- **XSS defences:** the tokens are readable by any script on the page, so the page only runs scripts that carry a per-request CSP nonce. Injected inline scripts and event handlers are blocked. There are no third-party scripts, and React escapes everything it renders.
- **Sessions:** one per sign-in. Logout deletes it on the server and clears the storage, which also signs out the other open tabs. A session ends 7 days after sign-in.
- **Passwords:** argon2id. Sign-in gives the same error, in the same time, for a wrong password and an unknown email.

| Endpoint | Auth | Purpose |
|---|---|---|
| `POST /api/auth/signup` | public | Create the account; returns the user and both tokens |
| `POST /api/auth/signin` | public | Sign in; returns the user and both tokens |
| `POST /api/auth/refresh` | refresh token in the body | Rotate the session's tokens |
| `POST /api/auth/logout` | refresh token in the body | End the session |
| `GET /api/users/me` | `Authorization: Bearer` | The signed-in user (protected) |

## Two ways to hold the tokens

The repository has two versions of the same app, on two branches:

- [`main`](https://github.com/bassamZakaria/nestjs-nextjs-auth/tree/main) keeps the tokens in `HttpOnly` cookies. **This is the submitted version.**
- [`feat/bearer-localstorage`](https://github.com/bassamZakaria/nestjs-nextjs-auth/tree/feat/bearer-localstorage) keeps them in `localStorage` and sends them as a Bearer header. It is a comparison variant.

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

It needs no configuration: it forwards `/api/*` to the API on port 4000. Open **http://localhost:3000**.

**4. Tests and checks**, in either folder:

```bash
npm run lint && npm run typecheck && npm test && npm run build
```

The tests start their own in-memory MongoDB, so they need neither Docker nor a database. The backend's `npm ci` downloads that MongoDB binary once, so the first install is slower.

## Roadmap

**Next: passwordless login.** An email magic link or one-time code, reusing the same sessions and tokens.

- [ ] Email verification on sign-up
- [ ] Password reset
- [ ] Multi-factor authentication (TOTP / passkeys)
- [ ] "Sign out everywhere" and a list of active sessions

## Known limitations

- Any script that runs on the page can read both tokens. The CSP makes injecting one much harder, but it cannot protect against a compromised dependency that ships inside the app's own bundle.
- A copied access token keeps working after logout until it expires (at most 15 minutes).
- Every page is rendered per request, because the CSP nonce must be new each time. Pages cannot be cached on a CDN.
- Sign-up reveals whether an email is taken (`409`). Email verification closes this.
- Rate-limit counters are in memory, so they are per instance and reset on restart. Behind the Next.js proxy the per-IP limits are shared by all users; only the per-email sign-in limit is per user.
- The field rules are written twice, once in the API and once in the web app, and kept in sync by tests on each side. A monorepo workspace with a shared package was considered and left out: for two apps sharing about ten lines, the tooling would add more than it removes.
- The Docker setup is for local review: it runs over plain HTTP and makes a new JWT secret on every start. Production needs TLS in front of Next.js, `NODE_ENV=production` and a fixed secret.
