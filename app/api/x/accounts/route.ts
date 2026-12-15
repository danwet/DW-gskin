import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { lijstXAccounts, socialitConfigured, verbreekXVerbinding, xFoutAntwoord } from "@/lib/x/socialit";

export const dynamic = "force-dynamic";

const accountId = z.string().trim().regex(/^[A-Za-z0-9_-]{3,100}$/);

export async function GET(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  if (!socialitConfigured()) {
    return Response.json({ configured: false, accounts: [], missing: ["SOCIALIT_API_KEY"] });
  }
  try {
    const force = new URL(request.url).searchParams.get("force") === "1";
    const accounts = await lijstXAccounts(force);
    return Response.json({ configured: true, accounts });
  } catch (fout) {
    const { status, body } = xFoutAntwoord(fout);
    return Response.json({ configured: true, accounts: [], ...body }, { status });
  }
}

export async function DELETE(req: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const parsed = z.object({ id: accountId }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ongeldig X-account." }, { status: 400 });
  if (!socialitConfigured()) {
    return Response.json({ error: "Socialit is nog niet geconfigureerd.", code: "not_configured" }, { status: 503 });
  }
  try {
    await verbreekXVerbinding(parsed.data.id);
    return Response.json({ ok: true });
  } catch (fout) {
    const { status, body } = xFoutAntwoord(fout);
    return Response.json(body, { status });
  }
}
