import type { ApiError } from "@traghetto/shared";
import { strings } from "./strings";

/** The server writes English; known messages are translated, with their numbers kept. */
export function localizeServerMessage(message: string): string {
  const numbers = message.match(/\d+/g) ?? [];
  const known = strings.serverErrors[message.replace(/\d+/g, "#")];
  return known ? known.replace(/#/g, () => numbers.shift() ?? "#") : message;
}

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly category: string,
    /** The server's English text, for code that matches on it. */
    readonly serverMessage: string,
  ) {
    super(localizeServerMessage(serverMessage));
  }
}

/** JSON API client. Cookies are same-origin; the browser adds the Origin header for CSRF checks. */
export async function api<T = void>(
  path: string,
  init: { method?: string; json?: unknown } = {},
): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method: init.method ?? "GET",
    credentials: "same-origin",
    ...(init.json !== undefined && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(init.json),
    }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiError | null;
    throw new ApiRequestError(
      res.status,
      body?.error.category ?? "unexpected_error",
      body?.error.message ?? `Request failed (${res.status})`,
    );
  }
  // 202 and 204 responses have no body.
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
