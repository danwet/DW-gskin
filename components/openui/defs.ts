import { z } from "zod/v4";

/**
 * Gedeelde definities van de OpenUI-blokken. De server bouwt hiermee de
 * bibliotheekspecificatie (zonder React), de client de renderers. Namen,
 * beschrijvingen en props-schema's moeten dus overeenkomen.
 */

export const ROOT_NAAM = "Inhoud";
export const ROOT_BESCHRIJVING =
  "De inhoud van de mailkaart: een verticale lijst van blokken in de gewenste volgorde.";

/** Actiesoorten voor de dynamische knop. Alleen deze mogen worden gebruikt. */
export const ACTIE_SOORTEN = [
  "betaal",
  "snooze",
  "apart",
  "declareer",
  "afmelden",
  "archief",
  "prullenbak",
] as const;
export type ActieSoort = (typeof ACTIE_SOORTEN)[number];

export const blokken = {
  Samenvatting: {
    description: "Korte samenvatting van de mail in 1–2 zinnen.",
    props: z.object({ tekst: z.string() }),
  },
  Actie: {
    description: "Eén openstaande actie, met optioneel de uiterste datum erbij.",
    props: z.object({ tekst: z.string(), deadline: z.string().optional() }),
  },
  Deadline: {
    description: "Een termijn. hard=false wanneer er geen harde datum is gevonden.",
    props: z.object({ tekst: z.string(), hard: z.boolean() }),
  },
  Gevolg: {
    description: "Wat de afzender zegt dat er gebeurt als je wacht, met optioneel een bron.",
    props: z.object({ tekst: z.string(), bron: z.string().optional() }),
  },
  Factuur: {
    description: "Factuurgegevens met een knop om de factuur te bekijken.",
    props: z.object({
      leverancier: z.string(),
      bedrag: z.string(),
      vervaldatum: z.string().optional(),
      factuurnummer: z.string().optional(),
    }),
  },
  Bijlage: {
    description: "Een bijlage met een knop om hem te openen.",
    props: z.object({ label: z.string() }),
  },
  Bron: {
    description: "Een letterlijk fragment uit de mail of bijlage, met waar het vandaan komt.",
    props: z.object({ tekst: z.string(), bron: z.string() }),
  },
  Knop: {
    description:
      "Een actieknop. Gebruik alleen een soort die voor deze mail relevant is.",
    props: z.object({ label: z.string(), soort: z.enum(ACTIE_SOORTEN) }),
  },
  Concept: {
    description: "Een klaargezet concept-antwoord, kort weergegeven.",
    props: z.object({ tekst: z.string() }),
  },
} as const;

export type BlokNaam = keyof typeof blokken;
