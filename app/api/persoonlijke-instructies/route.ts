import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import {
  bewaarPersoonlijkeInstructies,
  leesPersoonlijkeInstructies,
} from "@/lib/agent/persoonlijke-instructies";
import { verwerkWerkafspraken } from "@/lib/agent/werkafspraken-verwerken";

export const dynamic = "force-dynamic";

const invoer = z.object({
  werkafspraken: z.string().max(60_000).optional(),
  persoonlijkeDetails: z.string().max(60_000).optional(),
});

export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  try {
    return Response.json(await leesPersoonlijkeInstructies(user.id));
  } catch {
    return Response.json({ error: "Persoonlijke instellingen konden niet worden geladen." }, { status: 503 });
  }
}

export async function PUT(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const parsed = invoer.safeParse(await request.json().catch(() => null));
  if (!parsed.success || (parsed.data.werkafspraken === undefined && parsed.data.persoonlijkeDetails === undefined)) {
    return Response.json({ error: "Ongeldige persoonlijke instellingen." }, { status: 400 });
  }
  try {
    const huidig = await leesPersoonlijkeInstructies(user.id);
    let werkafspraken = parsed.data.werkafspraken ?? huidig.werkafspraken;
    let verwerkt = false;
    if (parsed.data.werkafspraken !== undefined && parsed.data.werkafspraken !== huidig.werkafspraken) {
      try {
        werkafspraken = await verwerkWerkafspraken(huidig.werkafspraken, parsed.data.werkafspraken);
        verwerkt = true;
      } catch (error) {
        return Response.json({
          error: error instanceof Error
            ? "De werkafspraken zijn niet opgeslagen: " + error.message
            : "De werkafspraken konden niet door AI worden verwerkt.",
        }, { status: 502 });
      }
    }
    const volgende = await bewaarPersoonlijkeInstructies(user.id, {
      werkafspraken,
      persoonlijkeDetails: parsed.data.persoonlijkeDetails ?? huidig.persoonlijkeDetails,
    });
    return Response.json({ ...volgende, verwerkt });
  } catch {
    return Response.json({ error: "Opslaan van persoonlijke instellingen is mislukt." }, { status: 503 });
  }
}
