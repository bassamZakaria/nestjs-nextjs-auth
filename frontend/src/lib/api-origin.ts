const { origin } = new URL(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000");

// A value without a scheme, such as "localhost:4000", parses to the origin "null" and would send every call to the web app itself.
if (origin === "null") throw new Error("NEXT_PUBLIC_API_URL must be an http(s) URL");

// Inlined into the browser bundle by `next build`: it must be the address the browser uses to reach the API.
export const API_ORIGIN = origin;
