import { ProviderError } from "@traghetto/core";
import { secretBox } from "../instance";

export const icsUrlAad = (connectionId: string) => `connections:${connectionId}`;

/** The stored link, opened. Never log it or return it to the browser. */
export async function openIcsUrl(env: Env, connectionId: string): Promise<string> {
  const sealed = await env.DB.prepare("SELECT ics_url FROM connections WHERE id = ?")
    .bind(connectionId)
    .first<string | null>("ics_url");
  if (!sealed) throw new ProviderError("feed_unavailable", "Calendar link removed");
  return (await secretBox(env)).decrypt(sealed, "ics-url", icsUrlAad(connectionId));
}
