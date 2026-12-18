import type { MailAssessment } from "./types";
import { isDringendeDienstwaarschuwing } from "../actie-tekst";
import { invoiceTier } from "./invoice-tier";
import { deadlineIsNow, deadlineTier } from "./deadline-tier";

/**
 * Waar een kaart hoort: Moet, Mag, Hoeft niet of Declareren. Eén functie voor
 * het dashboard én de notificaties — anders kan hetzelfde label op twee plekken
 * iets anders zeggen.
 */
export function focusTabFor(item: MailAssessment, nowMs = Date.now()): "urgent" | "later" | "info" | "declare" {
  if (item.invoice && item.declaration === "pending") return "declare";
  return cardTier(item, nowMs);
}

/** Drie dagen: dichterbij dan dat is het echt iets voor vandaag. */
export const URGENT_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

export function cardTier(item: MailAssessment, nowMs: number): "urgent" | "later" | "info" {
  if (item.snoozedUntil && Date.parse(item.snoozedUntil) > nowMs) {
    return item.snoozedTier ?? "later";
  }
  if (item.focusCorrectie) {
    return item.focusCorrectie === "moet" ? "urgent" : item.focusCorrectie === "mag" ? "later" : "info";
  }
  // Een automatische incasso is nooit een te betalen factuur: hij vraagt niets
  // en hoort dus niet in "Moet". Zodra de incassodatum bekend is, wordt hij uit
  // Focus/Mag gefilterd (TodayView) en staat hij op de tijdlijn en Up to date.
  if (item.incasso) return "later";
  // Een concrete waarschuwing dat een dienst stopt of een accounttegoed leeg
  // raakt, vraagt nu aandacht, ook als het model die als info had ingedeeld.
  if (isDringendeDienstwaarschuwing(
    [item.subject, item.shortSubject, item.nextAction, item.priorityReason, item.impact].join("\n"),
  )) return "urgent";
  // Een openstaande factuur volgt zijn uiterste betaaldatum: dichtbij is nu,
  // ver weg mag wachten. Zo werkt het ook voor kaarten van vóór deze regel.
  if (invoiceTier(item.invoice, nowMs)) return invoiceTier(item.invoice, nowMs) === "moet" ? "urgent" : "later";
  // Heb je zelf al geantwoord, dan is dit nooit "hoeft niet": je hebt er naar
  // gehandeld, dus het verdient op z'n minst een plek in Mag.
  if (item.userReplied && (item.tier === "hoeft_niet" || item.classification === "info")) return "later";
  // Een datum die de mail zelf noemt wint van een rustig oordeel: een
  // abonnement dat bijna verloopt of een afspraak die nadert is nu belangrijk.
  // Een bevestiging of informatieve mail met een datum (bijvoorbeeld de datum
  // waarop iets is opgezegd) vraagt niets van je en wordt nooit urgent.
  const informatief = item.classification === "info" || item.classification === "unclassified";
  if (!informatief && !item.handledByUser && deadlineIsNow(item.deadline, nowMs)) return "urgent";
  // En andersom: een datum die nog ver weg is houdt de kaart in Mag, ook als
  // het model hem vandaag al belangrijk vindt. De datum bepaalt het moment.
  // Iemand die op jouw antwoord wacht is altijd nu: een verre datum dempt dat
  // niet, anders ontsnapt zo'n mail aan de aandacht.
  if (!informatief && !item.handledByUser && item.classification !== "reply_needed" &&
      deadlineTier(item.deadline, nowMs) === "later") return "later";
  // Het model beoordeelt de urgentie; dat is het hele punt van deze app.
  if (item.tier) {
    if (item.tier === "moet") return "urgent";
    if (item.tier === "hoeft_niet") return "info";
    return "later";
  }
  if (item.classification === "info" || item.classification === "unclassified") return "info";
  // Iemand wacht op antwoord: dat is nu.
  if (item.classification === "reply_needed") return "urgent";
  if (item.classification === "action_needed") {
    // Een factuur of betaalverzoek vraagt om geld en blijft dus staan.
    if (item.invoice) return "urgent";
    // Alleen "Moet" als er tijdsdruk is. Een verzoek zonder deadline — zoals een
    // incasso-machtiging activeren — mag ook later, dus die hoort in "Mag".
    if (!item.deadline) return "later";
    const deadline = Date.parse(`${item.deadline}T23:59:59`);
    if (!Number.isFinite(deadline)) return "later";
    return deadline - nowMs <= URGENT_WINDOW_MS ? "urgent" : "later";
  }
  return "later";
}

/** Het label zoals het in de notificaties staat. */
export function focusLabelFor(item: MailAssessment, nowMs = Date.now()): string {
  switch (focusTabFor(item, nowMs)) {
    case "urgent":
      return "Moet";
    case "later":
      return "Mag";
    case "declare":
      return "Declareren";
    default:
      return "Hoeft niet";
  }
}
