import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { startXVerbinding, socialitConfigured, SocialitError } from "@/lib/x/socialit";

export const dynamic = "force-dynamic";

function instellingen(origin: string, status: string, reason?: string) {
  const url = new URL("/instellingen", origin);
  url.searchParams.set("socialit", "x");
  url.searchParams.set("x", status);
  if (reason) url.searchParams.set("reason", reason.slice(0, 120));
  return Response.redirect(url, 303);
}

export async function GET(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const url = new URL(request.url);
  if (!socialitConfigured()) return instellingen(url.origin, "not_configured");
  const reconnect = z.string().trim().regex(/^[A-Za-z0-9_-]{3,100}$/).safeParse(url.searchParams.get("reconnect"));
  try {
    const verbinding = await startXVerbinding(url.origin, reconnect.success ? reconnect.data : null);
    return Response.redirect(verbinding.url, 303);
  } catch (fout) {
    const reden = fout instanceof SocialitError ? fout.code : "connect_error";
    return instellingen(url.origin, "error", reden);
  }
}
