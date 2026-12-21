import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { bewaarAfvalInstellingen, leesAfvalInstellingen } from "@/lib/afval-instellingen";

export const dynamic = "force-dynamic";

const invoer = z.object({
  url: z.string().max(2000).optional(),
  postcode: z.string().max(32).optional(),
  huisnummer: z.string().max(32).optional(),
  bakken: z.array(z.enum(["papier", "plastic", "gft"])).max(10).optional(),
});

export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  try {
    return Response.json(await leesAfvalInstellingen(user.id));
  } catch {
    return Response.json({ error: "Afvalkalender-instellingen konden niet worden geladen." }, { status: 503 });
  }
}

export async function PUT(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const parsed = invoer.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Ongeldige afvalkalender-instellingen." }, { status: 400 });
  }
  try {
    return Response.json(await bewaarAfvalInstellingen(user.id, parsed.data));
  } catch (error) {
    console.error("Afvalkalender-instellingen opslaan mislukt:", error);
    return Response.json({ error: "Opslaan van afvalkalender-instellingen is mislukt." }, { status: 503 });
  }
}
