import { sessionUser, unauthorized } from "@/lib/api-auth";
import { wisXAccountsCache } from "@/lib/x/socialit";

export const dynamic = "force-dynamic";

function terug(origin: string, status: string, reason?: string) {
  const url = new URL("/instellingen", origin);
  url.searchParams.set("accounts", "x");
  url.searchParams.set("x", status);
  if (reason) url.searchParams.set("reason", reason.slice(0, 120));
  return Response.redirect(url, 303);
}

export async function GET(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const url = new URL(request.url);
  const error = url.searchParams.get("error");
  const errorMessage = url.searchParams.get("error_message") ?? undefined;
  if (error) return terug(url.origin, "error", errorMessage || error);
  const connected = url.searchParams.get("connected");
  const accountIds = url.searchParams.get("account_ids");
  if (!connected && !accountIds) return terug(url.origin, "error", "Geen koppelresultaat ontvangen.");
  wisXAccountsCache();
  return terug(url.origin, "connected");
}
