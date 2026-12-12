import { z } from "zod/v4";
import type { MailAssessment } from "./types";

export const mailSoorten = ["betaalbevestiging", "mislukte betaling", "factuur", "bestelling", "nieuwsbrief", "antwoordverzoek", "administratie", "incasso"] as const;
export const focusKeuze = z.enum(["moet", "mag", "hoeft_niet"]);
export type FocusKeuze = z.infer<typeof focusKeuze>;
export const voorkeurSchema = z.object({
  id: z.string().min(1).max(500),
  soort: z.enum(mailSoorten),
  afzender: z.email().max(254).optional(),
  keuze: focusKeuze,
});
export type MailVoorkeur = z.infer<typeof voorkeurSchema>;
export const correctieSchema = z.object({ bericht: z.string(), keuze: focusKeuze });
export const profielSleutel = z.enum(["zelfDeclareren", "bundelFacturen", "tijdslotEerst"]);
export type ProfielSleutel = z.infer<typeof profielSleutel>;
export type Voorkeurenprofiel = Record<ProfielSleutel, boolean>;

export function voorkeurenprofiel(bewaard: Partial<Voorkeurenprofiel>): Voorkeurenprofiel {
  return {
    zelfDeclareren: bewaard.zelfDeclareren ?? false,
    bundelFacturen: bewaard.bundelFacturen ?? false,
    tijdslotEerst: bewaard.tijdslotEerst ?? false,
  };
}

export const mediaProfielSchema = z.object({
  xAccounts: z.array(z.string().regex(/^[A-Za-z0-9_]{1,15}$/)).max(15).optional(),
  volgen: z.array(z.string().trim().min(1).max(80)).max(20),
  vermijden: z.array(z.string().trim().min(1).max(80)).max(20),
});
export type MediaProfiel = z.infer<typeof mediaProfielSchema>;
export const standaardMedia: MediaProfiel = { volgen: [], vermijden: [] };

export const mailGeheugenSchema = z.looseObject({
  media: mediaProfielSchema.optional(),
  revisie: z.number().int().nonnegative().optional(),
  zelfDeclareren: z.boolean().optional(),
  bundelFacturen: z.boolean().optional(),
  tijdslotEerst: z.boolean().optional(),
  voorkeuren: z.array(voorkeurSchema),
  correcties: z.record(z.string(), correctieSchema),
});
export type MailGeheugen = Partial<Voorkeurenprofiel> & {
  media?: MediaProfiel;
  voorkeuren: MailVoorkeur[];
  correcties: Record<string, z.infer<typeof correctieSchema>>;
};
export const focusNamen: Record<FocusKeuze, string> = { moet: "Moet", mag: "Mag", hoeft_niet: "Hoeft niet" };

export function meldtMislukteBetaling(onderwerp: string, tekst = "") {
  const actueel = onderwerp + "\n" + tekst.split(/\n(?:On .*wrote:|Op .*schreef|Van:|>)/i)[0].slice(0, 1800);
  return /betaling.{0,45}(mislukt|geweigerd|niet gelukt|niet verwerkt)|(?:payment|charge|debit).{0,35}(failed|declined|unsuccessful)|incasso.{0,30}(mislukt|geweigerd|gestorneerd)|(?:mislukte|geweigerde) betaling/i.test(actueel);
}

// Bewaar alleen een expliciet vervaluur, nooit een complete mail als voorkeur.
export function tijdslotUur(tekst: string) {
  const bron = tekst.split(/\n(?:On .*wrote:|Op .*schreef|Van:|>)/i)[0].slice(0, 1800);
  if (!isTijdslot(bron)) return;
  const tijden = new Set(Array.from(bron.matchAll(/\b(?:vervalt|uiterlijk|vóór|voor|tot)\s+(?:(?:vandaag|vanmiddag|om)\s+){0,2}([01]?\d|2[0-3])[:.]([0-5]\d)\b/gi),
    m => m[1].padStart(2, "0") + ":" + m[2]));
  if (tijden.size === 1) return [...tijden][0];
}

export function isTijdslot(...teksten: (string | null | undefined)[]) {
  return teksten.some(t => /\b(?:tijdslot|tijdvak|time slot)\b/i.test(t?.split(/\n(?:On .*wrote:|Op .*schreef|Van:|>)/i)[0].slice(0, 1800) ?? ""));
}

export function mailSoort(item: MailAssessment): typeof mailSoorten[number] | undefined {
  if (item.incasso) return "incasso";
  if (item.paymentFailed || meldtMislukteBetaling(item.subject, item.body)) return "mislukte betaling";
  if (item.invoice?.paymentStatus === "open_per_sender") return "factuur";
  if (item.payment || item.invoice?.paymentStatus === "paid_confirmed") return "betaalbevestiging";
  if (item.invoice) return "factuur";
  if (item.category === "newsletter") return "nieuwsbrief";
  if (item.shipment || item.category === "order") return "bestelling";
  if (item.classification === "reply_needed") return "antwoordverzoek";
  if (item.category === "admin") return "administratie";
}

export function voorkeurVoor(item: MailAssessment, voorkeuren: MailVoorkeur[]) {
  const soort = mailSoort(item);
  const afzender = item.fromEmail.trim().toLowerCase();
  const passend = voorkeuren.filter(regel => regel.soort === soort && (!regel.afzender || regel.afzender === afzender));
  return passend.find(regel => regel.afzender) ?? passend.find(regel => !regel.afzender);
}

export function pasMailGeheugenToe(item: MailAssessment, geheugen: MailGeheugen, voorbeelden: MailAssessment[] = []): MailAssessment {
  item = { ...item, tijdslotEerst: geheugen.tijdslotEerst && item.classification === "reply_needed" &&
    (!!item.tijdslotUur || isTijdslot(item.subject, item.nextAction, item.body)) || undefined };
  const correctie = Object.hasOwn(geheugen.correcties, item.conversationId) ? geheugen.correcties[item.conversationId] : undefined;
  if (correctie && correctie.bericht === item.sourceMessageId) {
    return { ...item, focusCorrectie: correctie.keuze, focusUitleg: "Door jou ingedeeld" };
  }
  if (mailSoort(item) === "mislukte betaling") {
    return { ...item, focusCorrectie: "moet", focusUitleg: "Controleer de melding over een mislukte betaling" };
  }
  if (item.payment && item.invoice?.paymentStatus === "open_per_sender") {
    return { ...item, focusCorrectie: "moet", focusUitleg: "Controleer of de betaalbevestiging over deze openstaande factuur gaat" };
  }
  const voorkeur = voorkeurVoor(item, geheugen.voorkeuren);
  if (!voorkeur) return item;
  const laatste = voorbeelden.filter(eerder => eerder.conversationId !== item.conversationId &&
    eerder.fromEmail.toLowerCase() === item.fromEmail.toLowerCase() && mailSoort(eerder) === voorkeur.soort)
    .slice(0, 3);
  const betwist = laatste.some(eerder => geheugen.correcties[eerder.conversationId]?.keuze !== voorkeur.keuze);
  return {
    ...item, focusCorrectie: voorkeur.keuze,
    focusUitleg: `Op basis van je voorkeur voor ${voorkeur.soort}` +
      (betwist ? ". Een vergelijkbaar bericht heb je anders ingedeeld." : ""),
  };
}
