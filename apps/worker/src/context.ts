import type { ApiError } from "@calendarbridge/shared";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type * as z from "zod/mini";

export interface Deps {
  /** Outbound fetch for provider calls; injectable for tests. */
  fetch: typeof fetch;
  now: () => number;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { deps: Deps; userId: string; sessionHash: string; sessionCreatedAt: number };
};

export type AppContext = Context<AppEnv>;

export function apiError(
  c: AppContext,
  status: ContentfulStatusCode,
  category: ApiError["error"]["category"],
  message: string,
) {
  return c.json<ApiError>({ error: { category, message } }, status);
}

/** Parses a JSON body with a zod schema. Returns null after writing a 400 response. */
export async function parseBody<S extends z.ZodMiniType>(
  c: AppContext,
  schema: S,
): Promise<z.infer<S> | null> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = schema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Origin of this installation, used for redirect URIs and CSRF checks. */
export function appOrigin(c: AppContext): string {
  return c.env.PUBLIC_URL ? new URL(c.env.PUBLIC_URL).origin : new URL(c.req.url).origin;
}

export function randomId(): string {
  return crypto.randomUUID();
}
