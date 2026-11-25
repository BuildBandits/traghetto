import type { ApiError } from "@calendarbridge/shared";

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly category: string,
    message: string,
  ) {
    super(message);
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
  return (res.status === 204 ? undefined : await res.json()) as T;
}
