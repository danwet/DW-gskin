"use client";

import { speelNotificatieGeluid } from "./geluid";
import { isSamSpraakBezig, leesSamStem, speelSam } from "./sam-stem";

export const NIEUWE_MAIL_VARIATIES = [
  "Hé, een nieuwe mail. Ik kijk even of jij er iets mee moet en anders laat ik het weten.",
  "Hé, je hebt een nieuwe mail. Ik kijk even of er iets voor je bij zit, anders laat ik het weten.",
  "Er is een nieuwe mail. Ik kijk even of jij er iets mee moet en anders hoor je niets.",
  "Nieuwe mail! Ik kijk even of er iets belangrijks tussen zit.",
  "Er is net een mail binnengekomen. Ik kijk even of jij er iets mee moet, anders laat ik het weten.",
  "Je hebt nieuwe mail. Ik kijk even of er actie nodig is, anders laat ik het weten.",
  "Hé Daniel, er is een nieuwe mail. Ik kijk even of jij er iets mee moet, anders laat ik het weten.",
];

export const ALLES_AFGEHANDELD_VARIATIES = [
  "Zo, alles afgehandeld! Je bent helemaal bij. Tijd voor koffie.",
  "Klaar! Alles is afgehandeld. Je bent helemaal bij.",
  "Zo, dat was de laatste. Je bent helemaal bij. Tijd voor een kopje koffie.",
  "Zo, alles weggewerkt! Je bent helemaal bij. Even genieten.",
  "Nou, dat ziet er goed uit. Alles afgehandeld, je bent helemaal bij.",
  "Helemaal klaar! Geen post-its meer. Tijd voor koffie.",
  "Zo, je bent helemaal bij. Alles wat aandacht nodig had, is geregeld.",
];

const SLEUTEL_NIEUWE_MAIL = "gskin-sam-mail-melding-v1";
const SLEUTEL_AFGEHANDELD = "gskin-sam-alles-afgehandeld-v1";

type VariatieOpdracht = { varianten: string[]; sleutel: string; bijFout?: () => void };

function isMac(): boolean {
  return typeof document !== "undefined" && document.documentElement.hasAttribute("data-gskin-desktop");
}

function kiesVariatie(varianten: string[], sleutel: string): string {
  const aantal = varianten.length;
  let index = Math.floor(Math.random() * aantal);
  try {
    const vorige = Number(localStorage.getItem(sleutel));
    if (Number.isInteger(vorige) && vorige >= 0 && vorige < aantal) index = (vorige + 1) % aantal;
    localStorage.setItem(sleutel, String(index));
  } catch { /* Zonder opslag blijft een willekeurige variant werken. */ }
  return varianten[index] ?? varianten[0];
}

export function kiesNieuweMailMelding(): string {
  return kiesVariatie(NIEUWE_MAIL_VARIATIES, SLEUTEL_NIEUWE_MAIL);
}

export function kiesAllesAfgehandeldMelding(): string {
  return kiesVariatie(ALLES_AFGEHANDELD_VARIATIES, SLEUTEL_AFGEHANDELD);
}

const wachtrij: VariatieOpdracht[] = [];
let verwerkingBezig = false;
let actieveSleutel: string | null = null;

function verwerkWachtrij(): void {
  if (verwerkingBezig) return;
  const volgende = wachtrij.shift();
  if (!volgende) return;
  verwerkingBezig = true;
  actieveSleutel = volgende.sleutel;
  const afronden = () => {
    verwerkingBezig = false;
    actieveSleutel = null;
    verwerkWachtrij();
  };
  const start = () => {
    if (!isMac()) {
      volgende.bijFout?.();
      afronden();
      return;
    }
    if (isSamSpraakBezig()) {
      window.setTimeout(start, 250);
      return;
    }
    speelSam(kiesVariatie(volgende.varianten, volgende.sleutel), leesSamStem().actief, (gebeurtenis) => {
      if (gebeurtenis === "fout") {
        volgende.bijFout?.();
        afronden();
      } else if (gebeurtenis === "klaar") {
        afronden();
      }
    });
  };
  start();
}

function spreek(opdracht: VariatieOpdracht): void {
  if (actieveSleutel === opdracht.sleutel || wachtrij.some(item => item.sleutel === opdracht.sleutel)) return;
  wachtrij.push(opdracht);
  verwerkWachtrij();
}

export function speelNieuweMailMelding(): void {
  if (!isMac()) {
    speelNotificatieGeluid();
    return;
  }
  spreek({ varianten: NIEUWE_MAIL_VARIATIES, sleutel: SLEUTEL_NIEUWE_MAIL, bijFout: speelNotificatieGeluid });
}

export function speelAllesAfgehandeldMelding(): void {
  if (!isMac()) return;
  spreek({ varianten: ALLES_AFGEHANDELD_VARIATIES, sleutel: SLEUTEL_AFGEHANDELD });
}
