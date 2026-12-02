// Inlined into the browser bundle by `next build`: it must be the address the browser uses to reach the API.
export const API_ORIGIN = new URL(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").origin;
