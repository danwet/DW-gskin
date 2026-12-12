import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { leesMailGeheugen, wijzigMailGeheugen } from "@/lib/agent/mail-geheugen";
import { mediaProfielSchema, standaardMedia, focusKeuze, mailSoort, pasMailGeheugenToe, profielSleutel, voorkeurenprofiel, voorkeurSchema } from "@/lib/agent/mail-voorkeur";
import { readAssessment } from "@/lib/agent/store";
import { listThreadMessages } from "@/lib/gmail/store";

const wijziging = z.discriminatedUnion("actie", [
  z.object({ actie: z.literal("corrigeer"), id: z.string().min(1).max(500), keuze: focusKeuze, onthoud: z.boolean() }),
  z.object({ actie: z.literal("media"), media: mediaProfielSchema }),
  z.object({ actie: z.literal("profiel"), sleutel: profielSleutel, actief: z.boolean() }),
  z.object({ actie: z.literal("bewerk"), regel: voorkeurSchema }),
  z.object({ actie: z.literal("verwijder"), id: z.string().min(1).max(500) }),
]);
export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  try {
    const geheugen = await leesMailGeheugen(user.id);
    return Response.json({ media: geheugen.media ?? standaardMedia, voorkeuren: geheugen.voorkeuren, profiel: voorkeurenprofiel(geheugen) });
  } catch {
    return Response.json({ error: "Mailgeheugen niet bereikbaar." }, { status: 503 });
  }
}
export async function POST(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const parsed = wijziging.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ongeldige voorkeur." }, { status: 400 });
  const body = parsed.data;
  try {
    if (body.actie === "corrigeer") {
      const item = await readAssessment(body.id);
      if (!item || (item.source === "scan" && item.ownerId !== user.id) ||
        (item.mailbox === "gmail" && !(await listThreadMessages(user.id, item.conversationId)).length)) {
        return Response.json({ error: "Bericht niet gevonden." }, { status: 404 });
      }
      const soort = mailSoort(item);
      const afzender = item.fromEmail.trim().toLowerCase();
      const regel = voorkeurSchema.safeParse({ id: `${soort}:${afzender}`, soort, afzender, keuze: body.keuze });
      if (body.onthoud && !regel.success) return Response.json({ error: "Het berichttype of de afzender is onvoldoende zeker." }, { status: 400 });
      const geheugen = await wijzigMailGeheugen(user.id, huidig => {
        huidig.correcties = { ...huidig.correcties, [item.conversationId]: { bericht: item.sourceMessageId, keuze: body.keuze } };
        if (body.onthoud && regel.success) {
          huidig.voorkeuren = [...huidig.voorkeuren.filter(v => v.id !== regel.data.id), regel.data];
        }
      });
      return Response.json({ item: pasMailGeheugenToe(item, geheugen) });
    }
    const geheugen = await wijzigMailGeheugen(user.id, huidig => {
      if (body.actie === "media") huidig.media = body.media;
      else if (body.actie === "profiel") huidig[body.sleutel] = body.actief;
      else if (body.actie === "verwijder") huidig.voorkeuren = huidig.voorkeuren.filter(regel => regel.id !== body.id);
      else {
        const identiteit = huidig.voorkeuren.find(regel => regel.id === body.regel.id);
        if (identiteit) huidig.voorkeuren = huidig.voorkeuren.map(regel =>
          regel.id === identiteit.id ? { ...regel, keuze: body.regel.keuze } : regel);
      }
    });
    return Response.json({ media: geheugen.media ?? standaardMedia, voorkeuren: geheugen.voorkeuren, profiel: voorkeurenprofiel(geheugen) });
  } catch {
    return Response.json({ error: "Mailgeheugen kon niet worden bijgewerkt." }, { status: 503 });
  }
}
