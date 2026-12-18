import { shiftToLogicalDay } from "../day-boundary";
import { isDringendeDienstwaarschuwing } from "../actie-tekst";
import type { MailAssessment } from "./types";

export type UrgencyTone = "red" | "orange" | "yellow" | "blue" | "green" | "grey";

export const DEFAULT_TIME_ZONE = "Europe/Amsterdam";

export type Urgency = {
  tone: UrgencyTone;
  label: string;
  /** Deadline as a date at local midnight, for sorting within a tone. */
  deadlineValue: number | null;
  /** Human deadline text, or the "no deadline" fallback. */
  deadlineText: string;
};

const TONE_ORDER: Record<UrgencyTone, number> = {
  red: 0,
  orange: 1,
  yellow: 2,
  blue: 3,
  green: 4,
  grey: 5,
};

function startOfDayInZone(timeZone: string, now: Date): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return new Date(pick("year"), pick("month") - 1, pick("day"));
}

export function parseDeadline(deadline: string | null | undefined): Date | null {
  if (!deadline) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(deadline.trim());
  if (!match) return null;
  const [, year, month, day] = match.map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

function daysBetween(then: Date, now: Date): number {
  const thenMidnight = new Date(then.getFullYear(), then.getMonth(), then.getDate());
  const nowMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((thenMidnight.getTime() - nowMidnight.getTime()) / 86_400_000);
}

function formatDeadline(date: Date): string {
  // Nederlands: de maand met een kleine letter ("26 nov 2026", niet "26 Nov").
  return date.toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
}

/**
 * Deterministic urgency from deadline + status, recomputed each time the data
 * is loaded so an open item can turn red tomorrow without a new mail or model call.
 */
export function urgencyFor(
  assessment: MailAssessment,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): Urgency {
  const handled = assessment.handledByUser === true;
  const needsAttention = assessment.needsAttention === true;
  const invoice = assessment.invoice;
  // Een factuur heeft vaak geen losse deadline in de mail; de uiterste
  // betaaldatum uit de factuur zelf telt dan als de deadline.
  // De betaaldatum van een factuur is alleen een deadline als de mail ook van
  // jou vraagt te betalen. Bij een automatische incasso of informatieve mail is
  // die datum niets om op te jagen.
  const vraagtBetaling =
    assessment.classification !== "waiting" && assessment.classification !== "info";
  const deadline =
    parseDeadline(assessment.deadline) ??
    (vraagtBetaling ? parseDeadline(invoice?.dueDate ?? null) : null);
  // De dag verspringt om 05:00: schuif het moment terug voordat we de
  // kalenderdag in de tijdzone bepalen.
  const today = startOfDayInZone(timeZone, shiftToLogicalDay(now));

  // Bij bewaren heeft het model gezegd of het gesprek klaar is of dat er nog
  // iets wacht; dat is dan de boodschap van de pil.
  if (assessment.savedAt && assessment.savedVerdict) {
    const gestopt = assessment.savedVerdict.stopped;
    return {
      tone: gestopt ? "green" : "red",
      label: gestopt ? "Afgerond" : "Actie wacht",
      deadlineValue: deadline?.getTime() ?? null,
      deadlineText: deadlineText(deadline),
    };
  }
  if (handled && !needsAttention) {
    // A paid invoice says so; "afgehandeld" belongs to mail without a bill.
    const label = invoice || assessment.declaration ? "Betaald" : "Afgehandeld";
    return { tone: "green", label, deadlineValue: deadline?.getTime() ?? null, deadlineText: deadlineText(deadline) };
  }
  if (invoice?.paymentStatus === "paid_confirmed" && !needsAttention) {
    return { tone: "green", label: "Betaald bevestigd", deadlineValue: deadline?.getTime() ?? null, deadlineText: deadlineText(deadline) };
  }
  if (isDringendeDienstwaarschuwing(
    [assessment.subject, assessment.shortSubject, assessment.nextAction, assessment.priorityReason, assessment.impact].join("\n"),
  )) {
    return { tone: "red", label: "Vandaag", deadlineValue: deadline?.getTime() ?? null, deadlineText: deadlineText(deadline) };
  }
  if (assessment.classification === "unclassified") {
    return { tone: "yellow", label: "Gemist", deadlineValue: deadline?.getTime() ?? null, deadlineText: deadlineText(deadline) };
  }
  if (assessment.classification === "info") {
    return { tone: "blue", label: "Ter informatie", deadlineValue: deadline?.getTime() ?? null, deadlineText: deadlineText(deadline) };
  }
  if (assessment.classification === "waiting") {
    return { tone: "orange", label: "Mijn actie", deadlineValue: deadline?.getTime() ?? null, deadlineText: deadlineText(deadline) };
  }

  // Een factuur met een uiterste betaaldatum zegt zelf hoe lang je nog hebt.
  // Het tijdvak bepaalt de kleur: rood onder de 3 dagen, oranje tot 10, blauw
  // daarboven.
  if (deadline && invoice && vraagtBetaling) {
    const dagen = daysBetween(deadline, today);
    const value = deadline.getTime();
    const text = deadlineText(deadline);
    if (dagen < 0) {
      return { tone: "red", label: `${Math.abs(dagen)} ${Math.abs(dagen) === 1 ? "dag" : "dagen"} verlopen`, deadlineValue: value, deadlineText: text };
    }
    if (dagen === 0) return { tone: "red", label: "Vandaag", deadlineValue: value, deadlineText: text };
    if (dagen < 3) return { tone: "red", label: `In ${dagen} ${dagen === 1 ? "dag" : "dagen"}`, deadlineValue: value, deadlineText: text };
    if (dagen <= 10) return { tone: "orange", label: `In ${dagen} dagen`, deadlineValue: value, deadlineText: text };
    return { tone: "blue", label: `In ${dagen} dagen`, deadlineValue: value, deadlineText: text };
  }

  if (deadline) {
    const diff = daysBetween(deadline, today);
    if (diff < 0) {
      return { tone: "red", label: "Deadline verstreken", deadlineValue: deadline.getTime(), deadlineText: deadlineText(deadline) };
    }
    if (diff === 0) {
      return { tone: "red", label: "Vandaag", deadlineValue: deadline.getTime(), deadlineText: deadlineText(deadline) };
    }
    if (diff === 1) {
      return { tone: "orange", label: "Morgen", deadlineValue: deadline.getTime(), deadlineText: deadlineText(deadline) };
    }
    if (diff === 2) {
      return { tone: "orange", label: "Overmorgen", deadlineValue: deadline.getTime(), deadlineText: deadlineText(deadline) };
    }
    if (diff === 3) {
      // Dezelfde datum als in de sheet, geen ruimer tijdvak: anders lijkt de
      // pil iets anders te zeggen dan de uiterste datum eronder.
      return { tone: "orange", label: "Over 3 dagen", deadlineValue: deadline.getTime(), deadlineText: deadlineText(deadline) };
    }
    // Ook een datum verder weg zegt hoe lang je nog hebt, met dezelfde vorm en
    // kleur als bij een factuur: oranje tot tien dagen, blauw daarboven.
    return {
      tone: diff <= 10 ? "orange" : "blue",
      label: `In ${diff} dagen`,
      deadlineValue: deadline.getTime(),
      deadlineText: deadlineText(deadline),
    };
  }

  // Iets dat actie vraagt maar geen datum heeft, is niet urgent: rood is voor
  // de kaarten in Moet, hier is het neutraal.
  if (assessment.classification === "action_needed" || assessment.classification === "reply_needed") {
    return { tone: "blue", label: "Geen tijdsdruk", deadlineValue: null, deadlineText: deadlineText(null) };
  }
  if (invoice?.paymentStatus === "unknown") {
    return { tone: "blue", label: "Betaalstatus controleren", deadlineValue: null, deadlineText: deadlineText(null) };
  }
  if (invoice?.paymentStatus === "open_per_sender") {
    return { tone: "blue", label: "Openstaand volgens afzender", deadlineValue: null, deadlineText: deadlineText(null) };
  }
  return { tone: "blue", label: "Geen tijdsdruk", deadlineValue: null, deadlineText: deadlineText(null) };
}

function deadlineText(deadline: Date | null): string {
  return deadline ? formatDeadline(deadline) : "Geen deadline";
}

/** Order by tone, then by earliest deadline, then most recent message. */
/**
 * Newest mail first. The urgency pill still shows per card, but it no longer
 * drives the order: the list reads like a chronological inbox.
 */
export function orderNewestFirst(items: MailAssessment[]): MailAssessment[] {
  return [...items].sort((a, b) => {
    const aTime = Date.parse(a.receivedAt || "");
    const bTime = Date.parse(b.receivedAt || "");
    if (Number.isNaN(aTime) && Number.isNaN(bTime)) return 0;
    if (Number.isNaN(aTime)) return 1;
    if (Number.isNaN(bTime)) return -1;
    return bTime - aTime;
  });
}

