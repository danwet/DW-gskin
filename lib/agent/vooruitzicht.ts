import { z } from "zod/v4";
import { cardTier } from "./focus-tab";
import { dedupeInvoices, factuurSleutel, leverancierSleutel } from "./factuur-samenvoegen";
import { isTijdslot, mailSoort, tijdslotUur, type Voorkeurenprofiel } from "./mail-voorkeur";
import { sorteerOpUrgentie } from "./sorteer";
import { isDringendeDienstwaarschuwing } from "../actie-tekst";
import type { MailAssessment } from "./types";

export const sectieNamen = {
  betalen: "Te betalen",
  beantwoorden: "Te beantwoorden",
  beslissen: "Beslissing nodig",
  wachten: "In afwachting",
  voorbereiden: "Voorbereiden",
};
export const sectieSchema = z.enum(["betalen", "beantwoorden", "beslissen", "wachten", "voorbereiden"]);
type Sectie = z.infer<typeof sectieSchema>;
export const vooruitzichtSchema = z.strictObject({
  samenvatting: z.string().trim().min(1).max(620),
  secties: z.array(z.strictObject({ soort: sectieSchema, ids: z.array(z.string()).min(1).max(12) })).min(1).max(5),
});
export type VooruitzichtPlan = z.infer<typeof vooruitzichtSchema>;
export type Aandachtspunt = { item: MailAssessment; soort: Sectie; dringend: boolean; termijn?: string; declaratie?: boolean };

export function aandachtspunten(items: MailAssessment[], nu = Date.now(), profiel?: Voorkeurenprofiel | null): Aandachtspunt[] {
  const betaald = new Set(items.filter(item => item.paidAt || item.invoice?.paymentStatus === "paid_confirmed")
    .map(factuurSleutel).filter(Boolean));
  const actief = items.filter(item => {
    const sleutel = factuurSleutel(item);
    return !item.archivedAt && !item.handledByUser && !item.savedAt && !item.paidAt &&
      item.invoice?.paymentStatus !== "paid_confirmed" && !betaald.has(sleutel) &&
      !(item.sentAt && Date.parse(item.sentAt) >= Date.parse(item.receivedAt)) &&
      item.declaration !== "pending" && item.declaration !== "declared";
  });
  const punten: Aandachtspunt[] = items.flatMap(item => {
    // De status van een betaalde factuur sluit de aparte declaratieactie niet uit.
    if (item.declaration !== "pending" || !item.deadline || item.deadlineIsEstimate ||
        item.deadline === item.invoice?.dueDate || !Number.isFinite(Date.parse(item.deadline)) ||
        !/\b(?:declareer|declareren|declaratie indienen|onkosten indienen)\b/i.test(item.nextAction) ||
        (item.snoozedUntil && Date.parse(item.snoozedUntil) > nu)) return [];
    return [{ item, soort: "voorbereiden", dringend: dagNL(new Date(item.deadline)) <= dagNL(new Date(nu)),
      termijn: item.deadline, declaratie: true }];
  });
  for (const item of sorteerOpUrgentie(dedupeInvoices(actief), nu)) {
    // Een automatische incasso hoort niet bij de acties: het geld wordt vanzelf
    // afgeschreven. Hij staat op de tijdlijn en in Bestellingen.
    if (item.incasso) continue;
    if (item.snoozedUntil && Date.parse(item.snoozedUntil) > nu || cardTier(item, nu) === "info") continue;
    const type = mailSoort(item);
    const tegenstrijdig = item.payment && item.invoice?.paymentStatus === "open_per_sender";
    if (type !== "mislukte betaling" && !tegenstrijdig && (item.payment || item.shipment && item.classification !== "action_needed")) continue;
    const dienstwaarschuwing = isDringendeDienstwaarschuwing(
      [item.subject, item.shortSubject, item.nextAction, item.priorityReason, item.impact].join("\n"),
    );
    const dringend = dienstwaarschuwing || cardTier(item, nu) === "urgent";
    const termijn = item.invoice?.dueDate || (item.deadlineIsEstimate ? undefined : item.deadline) || undefined;
    let soort: Sectie | undefined;
    if (dienstwaarschuwing) soort = "beslissen";
    else if (tegenstrijdig || type === "mislukte betaling" || item.invoice?.paymentStatus === "unknown") soort = "beslissen";
    else if (item.classification === "waiting") soort = termijn ? "voorbereiden" : dringend ? "wachten" : undefined;
    else if (item.invoice?.paymentStatus === "open_per_sender") soort = "betalen";
    else if (item.classification === "reply_needed" || item.draftReply && !item.invoice) soort = "beantwoorden";
    else if (item.classification === "action_needed") soort = termijn && !dringend ? "voorbereiden" : "beslissen";
    if (!soort) continue;
    const bron = profiel ? {
      ...item, tijdslotEerst: profiel.tijdslotEerst && soort === "beantwoorden" &&
        (!!item.tijdslotUur || isTijdslot(item.subject, item.nextAction, item.body)),
    } : item;
    punten.push({ item: bron, soort, dringend, termijn });
  }
  punten.sort((a, b) => Number(b.dringend) - Number(a.dringend));
  const regel = prioriteit(punten, new Date(nu));
  if (regel) {
    const eersteFactuur = punten.indexOf(regel.later[0]);
    const tijdslotPositie = punten.indexOf(regel.tijdslot);
    if (tijdslotPositie > eersteFactuur) {
      punten.splice(tijdslotPositie, 1);
      punten.splice(eersteFactuur, 0, regel.tijdslot);
    }
  }
  return punten.slice(0, 12);
}

export function valideerVooruitzicht(waarde: unknown, punten: Aandachtspunt[]): VooruitzichtPlan | null {
  const resultaat = vooruitzichtSchema.safeParse(waarde);
  if (!resultaat.success) return null;
  const bron = new Map(punten.map(punt => [punt.item.conversationId, punt]));
  const gekozen = new Set<string>();
  const secties = new Set<Sectie>();
  for (const sectie of resultaat.data.secties) {
    if (secties.has(sectie.soort)) return null;
    secties.add(sectie.soort);
    for (const id of sectie.ids) {
      if (gekozen.has(id) || bron.get(id)?.soort !== sectie.soort) return null;
      gekozen.add(id);
    }
  }
  if (punten.some(punt => punt.dringend && !gekozen.has(punt.item.conversationId))) return null;
  return resultaat.data;
}

export function onzekereBetaling({ item, soort }: Aandachtspunt) {
  return soort === "beslissen" && (item.invoice?.paymentStatus === "unknown" ||
    !!item.payment && item.invoice?.paymentStatus === "open_per_sender");
}

export function gelijkeFactuuracties(punten: Aandachtspunt[]) {
  const groepen = new Map<string, Aandachtspunt[]>();
  for (const punt of punten) {
    const leverancier = leverancierSleutel(punt.item);
    if (!leverancier || !punt.termijn || punt.termijn !== punt.item.invoice?.dueDate ||
        (punt.soort !== "betalen" && !onzekereBetaling(punt))) continue;
    const sleutel = JSON.stringify([leverancier, punt.termijn, punt.soort, punt.dringend]);
    const groep = groepen.get(sleutel) ?? [];
    groep.push(punt);
    groepen.set(sleutel, groep);
  }
  return [...groepen.values()].filter(groep => groep.length > 1);
}

// Voor de briefing kan de eerstvolgende controle relevant zijn voordat de
// facturen volgens de daggrens naar Moet verhuizen.
export function eersteFactuurcontrole(punten: Aandachtspunt[]) {
  const eerste = punten[0];
  const groep = gelijkeFactuuracties(punten).find(g => g[0] === eerste && onzekereBetaling(eerste));
  return groep && punten.every(p => !p.dringend || groep.includes(p)) ? groep : undefined;
}

export function voorsteActieIds(plan: VooruitzichtPlan | null, punten: Aandachtspunt[]) {
  const ids = new Set(punten.filter(p => p.dringend).map(p => p.item.conversationId));
  const controle = eersteFactuurcontrole(punten);
  const eerste = plan?.secties[0];
  if (controle && eerste?.soort === "beslissen" &&
      controle.every(p => eerste.ids.includes(p.item.conversationId))) {
    controle.forEach(p => ids.add(p.item.conversationId));
  }
  return ids;
}

export function beschrijfFactuuractie(groep: Aandachtspunt[]) {
  const eerste = groep[0];
  const aantal = groep.length === 2 ? "twee" : groep.length.toLocaleString("nl-NL");
  const van = eerste.item.invoice?.supplier?.trim();
  const facturen = "de " + aantal + " facturen" + (van ? " van " + van : "");
  const actie = onzekereBetaling(eerste)
    ? "Controleer eerst of " + facturen + " al betaald zijn."
    : "Betaal " + facturen + ".";
  return actie + " De uiterste betaaldatum is " + datumVooruitzicht(eerste.termijn!) + ".";
}

export function titelAandachtspunt(punt: Aandachtspunt) {
  return punt.item.shortSubject || punt.item.subject || tekstAandachtspunt(punt).split(" · ")[0];
}

export function laterInBriefing(punt: Aandachtspunt) {
  return "Later kun je ‘" + titelAandachtspunt(punt).trim().replace(/[.!?]+$/, "").slice(0, 100) + "’ bekijken.";
}

export function tekstAandachtspunt({ item, soort, termijn }: Aandachtspunt) {
  const dienstwaarschuwing = isDringendeDienstwaarschuwing(
    [item.subject, item.shortSubject, item.nextAction, item.priorityReason, item.impact].join("\n"),
  );
  const actie = dienstwaarschuwing
    ? item.priorityReason?.trim() ? `Waarschuwing: ${item.priorityReason.trim()}` : "Waarschuwing"
    : mailSoort(item) === "mislukte betaling" ? "Controleer de mislukte betaling" :
    soort === "beslissen" && item.payment ? "Controleer of de betaalbevestiging bij deze factuur hoort" :
    soort === "beslissen" && item.invoice?.paymentStatus === "unknown" ? "Controleer of de factuur al betaald is" :
    item.nextAction?.trim().replace(/[.?!]+$/, "").slice(0, 170) || sectieNamen[soort];
  return `${actie} · ${item.from.slice(0, 90)}${termijn ? ` · uiterlijk ${datumVooruitzicht(termijn)}` : ""}`;
}

const dagNL = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });

export function prioriteit(punten: Aandachtspunt[], nu: Date) {
  const vandaag = dagNL(nu);
  const morgen = new Date(Date.parse(vandaag) + 86_400_000).toISOString().slice(0, 10);
  const klok = (d: Date) => d.toLocaleTimeString("nl-NL", {
    timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit",
  });
  const tijden = punten.flatMap(p => {
    if (!p.item.tijdslotEerst || p.soort !== "beantwoorden") return [];
    const datum = p.termijn && new Date(p.termijn);
    const bron = [p.item.subject, p.item.body || p.item.nextAction].join("\n");
    if (datum ? dagNL(datum) !== vandaag :
      !/\b(vandaag|vanmiddag)\b/i.test(bron) || dagNL(new Date(p.item.receivedAt)) !== vandaag) return [];
    const uur = datum && p.termijn?.includes("T") ? klok(datum) : p.item.tijdslotUur ?? tijdslotUur(bron);
    if (uur && uur <= klok(nu)) return [];
    return uur || datum ? [{ tijdslot: p, uur }] : [];
  }).sort((a, b) => (a.uur ?? "24:00").localeCompare(b.uur ?? "24:00"));
  const later = punten.filter(p => p.soort === "betalen" && p.termijn &&
    Number.isFinite(Date.parse(p.termijn)) && dagNL(new Date(p.termijn)) === morgen);
  return tijden.length && later.length ? { ...tijden[0], later } : undefined;
}

// Bewaak ook bij een afwijkend modelantwoord de bevestigde volgorde.
// Andere acties (zoals een al verlopen factuur) behouden hun plaats.
export function metPrioriteit(plan: VooruitzichtPlan, punten: Aandachtspunt[], nu: Date) {
  const regel = prioriteit(punten, nu);
  if (!regel) return plan;
  const { tijdslot, later } = regel;
  const id = tijdslot.item.conversationId;
  const secties = plan.secties.map(s => ({ ...s, ids: [...s.ids] }));
  const betaling = secties.find(s => s.soort === "betalen");
  // Een gemengde betaalsectie kan ook verlopen facturen bevatten.
  if (!betaling || !betaling.ids.every(i => later.some(p => p.item.conversationId === i))) return plan;
  const antwoord = secties.find(s => s.soort === "beantwoorden") ?? { soort: "beantwoorden" as const, ids: [] };
  antwoord.ids = [id, ...antwoord.ids.filter(i => i !== id)];
  if (!secties.includes(antwoord)) secties.splice(secties.indexOf(betaling), 0, antwoord);
  if (secties.indexOf(antwoord) > secties.indexOf(betaling)) {
    secties.splice(secties.indexOf(antwoord), 1);
    secties.splice(secties.indexOf(betaling), 0, antwoord);
  }
  const dagEnTijd = regel.uur ? "vandaag om " + regel.uur.replace(":", ".") + " uur" : "vandaag";
  const opening = "Beantwoord de mail over het tijdslot. Het vervalt " + dagEnTijd + ".";
  const samenvatting = opening + " " +
    (betaling.ids.length === 1 ? "De factuur vervalt op " +
      datumVooruitzicht(later.find(p => p.item.conversationId === betaling.ids[0])!.termijn!) + "." : "Bekijk daarna de facturen.");
  return { secties, samenvatting: secties.length === 2 && antwoord.ids.length === 1
    ? samenvatting : secties.slice(0, 2).map(s => {
      const punt = punten.find(p => p.item.conversationId === s.ids[0])!;
      return punt === tijdslot ? opening : tekstAandachtspunt(punt) + ".";
    }).join(" ") };
}

export function eenvoudigVooruitzicht(punten: Aandachtspunt[], nu = new Date()): VooruitzichtPlan | null {
  if (!punten.length) return null;
  const secties = new Map<Sectie, string[]>();
  for (const { soort, item } of [...punten].sort((a, b) => Number(b.dringend) - Number(a.dringend))) {
    if (!secties.has(soort)) secties.set(soort, []);
    secties.get(soort)!.push(item.conversationId);
  }
  const gesorteerd = [...punten].sort((a, b) => Number(b.dringend) - Number(a.dringend));
  const groepen = gelijkeFactuuracties(gesorteerd);
  const eerste = gesorteerd[0];
  const groep = groepen.find(g => g.includes(eerste));
  const tweede = gesorteerd.find(p => p !== eerste && !groep?.includes(p));
  const zin = (punt: Aandachtspunt) => {
    const actie = tekstAandachtspunt(punt).split(" · ")[0];
    return actie + (punt.termijn ? " uiterlijk " + datumVooruitzicht(punt.termijn) : "") + ".";
  };
  const eersteTekst = groep ? beschrijfFactuuractie(groep) : zin(eerste);
  const daarna = tweede ? tweede.dringend
    ? " " + zin(tweede)
    : " " + laterInBriefing(tweede) : "";
  const samenvatting = eersteTekst + daarna;
  return metPrioriteit({ samenvatting, secties: Array.from(secties, ([soort, ids]) => ({ soort, ids })) }, punten, nu);
}

export function datumVooruitzicht(datum: string) {
  const tijd = new Date(datum);
  return Number.isNaN(tijd.getTime()) ? datum : tijd.toLocaleDateString("nl-NL", { day: "numeric", month: "long", timeZone: "Europe/Amsterdam" });
}

// Groepeer alleen de betaalregels. Een selectie uit een groep maakt ook de
// overige openstaande facturen in die groep bereikbaar.
export function betaalGroepen(ids: string[], punten: Aandachtspunt[], bundelen: boolean) {
  const bron = new Map(punten.map(punt => [punt.item.conversationId, punt]));
  function sleutel(punt: Aandachtspunt) {
    const { item, soort } = punt;
    const factuur = item.invoice;
    const leverancier = leverancierSleutel(item);
    if (!bundelen || soort !== "betalen" || item.paidAt || item.payment ||
        factuur?.paymentStatus !== "open_per_sender" || !leverancier ||
        !factuur.dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(factuur.dueDate) ||
        !Number.isFinite(Date.parse(factuur.dueDate)) ||
        !factuur.currency || !/^[A-Z]{3}$/.test(factuur.currency) ||
        !Number.isFinite(factuur.amount)) return undefined;
    return JSON.stringify([leverancier, factuur.dueDate, factuur.currency]);
  }
  const getoond = new Set<string>();
  const groepen: Aandachtspunt[][] = [];
  for (const id of ids) {
    const punt = bron.get(id);
    if (!punt || getoond.has(id)) continue;
    const groepSleutel = sleutel(punt);
    const groep = groepSleutel ? punten.filter(kandidaat => sleutel(kandidaat) === groepSleutel) : [punt];
    groep.forEach(lid => getoond.add(lid.item.conversationId));
    groepen.push(groep);
  }
  return groepen;
}
