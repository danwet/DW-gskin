import { z } from "zod/v4";
import type { CalendarEvent } from "../types";
import type { Task } from "../tasks/types";
import { dashboardDate, shiftDag } from "../tasks/day";
import { afspraakNogActueel, factuurVoorVandaag, puntenVoorDagbriefing } from "./briefing-vandaag";
import type { MailAssessment } from "./types";
import { leesKandidaten } from "./lezen";
import { normaliseerStatus } from "../zendingsstatus";
import { aandachtspunten, datumVooruitzicht, tekstAandachtspunt, gelijkeFactuuracties, onzekereBetaling, eenvoudigVooruitzicht, prioriteit, type Aandachtspunt } from "./vooruitzicht";

export function dagActies(...args: Parameters<typeof aandachtspunten>) {
  return aandachtspunten(...args).filter(punt => punt.dringend);
}

export function nieuwsbron(item: Pick<MailAssessment,"from"|"fromEmail"|"subject">) {
  const naam = item.from?.split("<")[0].trim().replace(/^"|"$/g,"");
  if (!naam || naam.includes("@")) return (item.fromEmail || naam || "").split("@").pop() || "Nieuwsbrief";
  const leesbaar = naam.replace(/([a-z])([A-Z])/g,"$1 $2");
  const kerk = /^Baptisten\s+(.+?)\s+((?:De|Het)\s+.+)$/i.exec(leesbaar);
  if (kerk && /baptistengemeente/i.test(item.subject)) return "Baptistengemeente "+kerk[2];
  return leesbaar;
}

export function nieuwsItems(items: MailAssessment[]) {
  return items.filter(i => i.category === "newsletter" && !i.archivedAt && !i.savedAt && !i.handledAt && !i.handledByUser)
    .sort((a,b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
}

const kort = (s: string) => s.replace(/https?:\/\/\S+|\S+@\S+|<[^>]*>|(?:€|EUR)\s*[\d.,]+|\b[A-Z]{2}\d{2}[\w ]{10,30}/gi,"")
  .replace(/\s+/g," ").trim().slice(0,95);

const compact = (s: string) => kort(s).replace(/[.!?]+$/, "");
const genormaliseerd = (s: string) => s.trim().toLocaleLowerCase("nl-NL").replace(/\s+/g, " ");
const bezorgstatussen = new Set(["Klaar om op te halen", "Afgeleverd", "Opgehaald", "Ingeklaard",
  "Onderweg", "Verzonden", "Vertraagd", "Retour", "Aangekomen"]);

export function dagContext(events: CalendarEvent[], morgen: CalendarEvent[], taken: Task[], items: MailAssessment[], klok: number) {
  const dag = dashboardDate(new Date(klok));
  const planning = (lijst: CalendarEvent[], datum: string) => [
    ...lijst.filter(e => afspraakNogActueel({titel:e.title,datum,start:e.start,einde:e.end,heleDag:e.allDay,uur:e.hour,minuut:e.minute},datum,klok)).map(e => ({
      titel: kort(e.title), afspraak: true, minuut: e.hour*60+e.minute,
      sleutel: JSON.stringify(["agenda", e.id ?? genormaliseerd(e.title), datum, e.hour, e.minute]),
    })),
    ...taken.filter(t => !t.completed && t.dueDate === datum).map(t => ({
      titel: kort(t.title), afspraak: false, sleutel: JSON.stringify(["taak", t.id ?? genormaliseerd(t.title), datum, t.dueTime]), minuut: t.dueTime ? Number(t.dueTime.slice(0,2))*60+Number(t.dueTime.slice(3)) : 1440,
    })),
  ].filter(x => x.titel).sort((a,b) => Number(b.afspraak)-Number(a.afspraak) || a.minuut-b.minuut)
    .filter((x,i,a) => a.findIndex(y => y.titel === x.titel) === i).slice(0,10);
  const recent = (i: MailAssessment, dagen: number) => Date.parse(i.receivedAt) <= klok &&
    Date.parse(i.receivedAt) >= klok - dagen*86400000;
  const nieuws = nieuwsItems(items).filter(i => recent(i,3)).slice(0,5).map(i => ({
    van: kort(nieuwsbron(i)), titel: kort(i.subject),
  })).filter(n => n.titel);
  const bezorging = items.filter(i => i.shipment?.supplier && i.shipment.status && recent(i,1) && !i.handledByUser && factuurVoorVandaag(i,dag))
    .sort((a,b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))
    .map(i => {
      const zending = i.shipment!;
      const zendingId = zending.orderKey || zending.tracking || zending.orderNumber || i.conversationId;
      const status = normaliseerStatus(zending.status);
      return {
        leverancier: compact(zending.supplier), status,
        sleutel: JSON.stringify(["bezorging", genormaliseerd(zending.supplier), zendingId, status]),
        zendingId: JSON.stringify([genormaliseerd(zending.supplier), zendingId]),
      };
    }).filter((z,i,a) => bezorgstatussen.has(z.status) && a.findIndex(andere => andere.zendingId === z.zendingId) === i).slice(0,3);
  const lezen = leesKandidaten(items, klok).filter(k=>factuurVoorVandaag(k.item,dag)).map(k => ({
    van: kort(nieuwsbron(k.item)), titel: kort(k.item.subject), wanneer: k.wanneer,
    sleutel: JSON.stringify(["waarschuwing", k.item.sourceMessageId || k.item.conversationId]),
    waarschuwing: /waarschuw/i.test(k.item.nextAction || ""),
  })).filter(k => k.titel);
  return { dag, vandaag: planning(events,dag), morgen: planning(morgen,shiftDag(dag,1)), nieuws, bezorging, lezen };
}

type Dag = ReturnType<typeof dagContext>;
const nummers = (max: number) => z.array(z.number().int().positive()).max(max);
export const dagKeuze = z.strictObject({
  acties: nummers(12), vandaag: nummers(3), morgen: nummers(1), nieuws: nummers(2), bezorging: nummers(1),
  // Accepteer opgeslagen antwoorden van oudere clients. De ballon gebruikt deze tekst niet.
  tekst: z.string().trim().min(1).max(700).optional(),
});
export function dagSchema(dag: Pick<Dag, "vandaag" | "morgen" | "nieuws" | "bezorging">, aantal: number) {
  const bronnen = { ...dag, acties: { length: aantal } } as Record<string, unknown> & { acties: { length: number } };
  const properties: Record<string, unknown> = {};
  for (const [naam, veld] of Object.entries(dagKeuze.shape)) {
    if (naam === "tekst") continue;
    const n = (bronnen[naam] as { length: number }).length;
    const { type, maxItems } = z.toJSONSchema(veld as z.ZodType);
    properties[naam] = n ? { type, maxItems: Math.min(maxItems ?? n,n),
      items: { type:"integer", enum: Array.from({length:n},(_,i) => i+1) } } : { type:"array", const:[] };
  }
  return { type:"object", properties, required:Object.keys(properties), additionalProperties:false };
}

type Moment = Dag["vandaag"][number];
const gezamenlijk = (e: Moment) => e.afspraak &&
  /\b(?:muziekteam|teamdienst|repetitie|optreden|spelen met (?:het |mijn )?team|vergadering|overleg|sollicitatiegesprek|afspraak met)\b/i.test(e.titel);

function spreekTitel(titel: string) {
  return titel.replace(/^[‘’“”"']|[‘’“”"'.!]$/g,"").replace(/\s*[()]\s*/g," ").trim()
    .replace(/^(Afspraak|Teamoverleg|Vergadering|Repetitie|Overleg|Les|Optreden|Auto|Batterij|Planten|De|Een|Het)\b/, w => w.toLowerCase());
}

function afspraakZin(e: Moment, wanneer: "Vandaag" | "Morgen") {
  const titel = spreekTitel(e.titel).replace(/[.!?]+$/, "");
  if (/^spelen (?:met (?:het |je )?)?muziekteam$/i.test(titel)) return wanneer+" speel je met het muziekteam.";
  if (/^(?:een )?(?:afspraak|vergadering|repetitie|optreden|les)\b/i.test(titel))
    return wanneer+" heb je een "+titel.replace(/^een /i,"")+".";
  if (/^(team)?overleg\b/i.test(titel)) return wanneer+" heb je "+titel+".";
  if (/^(?:auto wassen|planten water geven|.+ (?:vervangen|ophalen|bellen|afmaken|inleveren|wassen))$/i.test(titel))
    return wanneer+" wil je "+titel.replace(/^auto wassen$/,"de auto wassen")+".";
  return wanneer+" staat ‘"+titel+"’ op je agenda.";
}

// Alleen de rol uit de bron gebruiken. Namen, bedragen en medische regels
// blijven op de kaart of in het document.
export function factuurRol(item: MailAssessment) {
  if (!item.invoice) return;
  const bron = [item.invoice.supplier,item.from,item.subject,item.shortSubject,item.nextAction].join(" ");
  if (/\b(?:tandarts(?:en)?(?:praktijk|factu(?:ur|ren))?|tandheelkund(?:e|ig centrum))\b/i.test(bron)) return "de tandarts";
}

function actieZin(punten: Aandachtspunt[]) {
  const p = punten[0];
  const factuur = p.item.invoice;
  if (p.soort === "beantwoorden" && !p.item.invoice) return beantwoordZin(p);
  if (!factuur || p.item.payment || (!onzekereBetaling(p) && p.soort !== "betalen")) {
    const actie = compact(tekstAandachtspunt(p).split(" · ")[0]);
    const afzender = compact(nieuwsbron(p.item));
    const onderwerp = compact(p.item.subject || p.item.shortSubject || "");
    const termijn = p.termijn ? ` Uiterlijk ${datumVooruitzicht(p.termijn)}.` : "";
    if (/^waarschuwing\b/i.test(actie)) {
      const reden = actie.replace(/^waarschuwing\s*:?\s*/i, "");
      const details = onderwerp && (!reden || !genormaliseerd(reden).includes(genormaliseerd(onderwerp))) ? ` Het gaat om ‘${onderwerp}’.` : "";
      return `Je hebt een waarschuwing${afzender ? ` van ${afzender}` : ""}.${details}${reden ? ` De reden is: ${reden}.` : ""} Het bericht staat voor je klaar.${termijn}`;
    }
    return actie ? `${actie}${afzender ? ` bij het bericht van ${afzender}` : ""}.${termijn} Het bericht staat voor je klaar.` : "";
  }
  const groep = gelijkeFactuuracties(punten).find(g => g.includes(p));
  const rol = factuurRol(p.item);
  const partij = compact(rol || factuur.supplier || p.item.from);
  const termijn = !rol && p.termijn ? " uiterlijk "+datumVooruitzicht(p.termijn) : "";
  const wat = groep ? (groep.length === 2 ? "twee" : groep.length)+" facturen" : "een factuur";
  const van = partij ? " van "+partij : "";
  if (p.soort === "betalen") return "Je moet "+(termijn ? termijn.trim()+" " : "nog ")+wat+van+" betalen.";
  return "Kijk"+termijn+" even of je "+(groep ? "de "+wat : "de factuur")+van+" al hebt betaald.";
}

// De voornaam van de afzender: "JenPklercq" wordt "Jen", "Corine Oerlemans"
// blijft "Corine". Alleen de rol; namen horen op de kaart, niet in de ballon.
function voornaam(van: string | undefined | null): string {
  const naam = (van ?? "").split("<")[0].trim().replace(/^["']|["']$/g, "");
  if (!naam || naam.includes("@")) return "";
  return naam.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[\s.,]+/).filter(Boolean)[0] ?? "";
}

// Nieuwe ontwikkelingen in spreektaal: warm, kort, eerste persoon ("ik").
// "Hoi, Jen heeft je net een email gestuurd met een vraag, ik heb alvast een
// concept gemaakt en voor je klaargezet." Zonder concept of naam blijft hij
// net zo vriendelijk maar concreet over wat er klaarstaat.
function beantwoordZin(p: Aandachtspunt) {
  const item = p.item;
  const naam = voornaam(item.from);
  const vraag = item.category === "question" || /\?/.test(item.subject ?? "");
  const aanhef = vraag
    ? (naam ? naam+" heeft je net een email gestuurd met een vraag" : "Je hebt net een email gekregen met een vraag")
    : (naam ? naam+" wacht op je antwoord" : "Er wacht iemand op je antwoord");
  const concept = Boolean(item.draftReply?.trim());
  const slot = concept
    ? ", ik heb alvast een concept gemaakt en voor je klaargezet."
    : ", ik heb hem voor je klaargezet.";
  return aanhef+slot;
}

export type Dagmededeling = { sleutels: string[]; tekst: string; afzender?: string; stemming?: "aandacht" | "alertheid"; betaalstatusOnzeker?: boolean };

export function dagMededelingen(punten: Aandachtspunt[], dag: Dag, nu: Date, overgeslagen: ReadonlySet<string>): Dagmededeling[] {
  const vandaagPunten = puntenVoorDagbriefing(punten, dag.dag);
  const regel = prioriteit(vandaagPunten, nu);
  const geordend = [...new Set([...(regel ? [regel.tijdslot, ...regel.later] : []), ...vandaagPunten])]
    .filter(punt => punt.dringend);
  const mailSleutel = (p: Aandachtspunt) => JSON.stringify([
    "mail", p.item.conversationId, p.soort, p.termijn, p.item.invoice?.amount ?? p.item.sourceMessageId,
  ]);
  const open = geordend.filter(p => !overgeslagen.has(mailSleutel(p)));
  const afspraken = [
    ...dag.vandaag.filter(gezamenlijk).map(e => ({ e, wanneer: "Vandaag" as const })),
    ...dag.vandaag.filter(e => !gezamenlijk(e)).map(e => ({ e, wanneer: "Vandaag" as const })),
  ].filter(({ e }) => !overgeslagen.has(e.sleutel));

  let begroet = false;
  const actie = (p: Aandachtspunt, lijst: Aandachtspunt[]): Dagmededeling => {
    const groep = gelijkeFactuuracties(lijst).find(g => g.includes(p)) ?? [p];
    const tijdslot = p === regel?.tijdslot;
    let tekst: string;
    if (tijdslot) {
      tekst = "Reageer "+(regel.uur ? "vóór "+regel.uur+" uur" : "vandaag")+" op het tijdslot. De mail staat klaar.";
    } else if (p.soort === "beantwoorden" && !p.item.invoice) {
      // De eerste persoonlijke melding opent met "Hoi"; daarna volgen de
      // ontwikkelingen elkaar gewoon op.
      let groet = "";
      if (!begroet) { begroet = true; groet = "Hoi, "; }
      tekst = groet+actieZin(groep);
    } else {
      tekst = actieZin(groep) + (p.item.invoice && !p.item.payment && (onzekereBetaling(p) || p.soort === "betalen")
        ? " "+(groep.length > 1 ? "Ze staan" : "Die staat")+" hieronder klaar." : "");
    }
    return { sleutels: groep.map(mailSleutel), tekst, afzender: !p.item.invoice && p.soort !== "beantwoorden" ? compact(nieuwsbron(p.item)) : undefined, betaalstatusOnzeker: groep.some(onzekereBetaling), stemming: tijdslot || (p.termijn && p.termijn.slice(0, 10) <= dag.dag) ? "alertheid" : "aandacht" };
  };

  const mededelingen: Dagmededeling[] = [];
  if (open[0] && (open[0] === regel?.tijdslot || open[0].soort === "beantwoorden" ||
      (open[0].termijn && open[0].termijn.slice(0,10) <= dag.dag))) {
    mededelingen.push(actie(open[0], open));
  }
  const agenda = afspraken.map(({ e, wanneer }) => ({ sleutels: [e.sleutel], tekst: afspraakZin(e, wanneer) }));
  if (agenda[0]) mededelingen.push(agenda[0]);
  const behandeld = new Set(mededelingen.flatMap(m => m.sleutels));
  for (const punt of open) {
    if (behandeld.has(mailSleutel(punt))) continue;
    const melding = actie(punt, open);
    melding.sleutels.forEach(sleutel => behandeld.add(sleutel));
    mededelingen.push(melding);
  }
  for (const lezen of dag.lezen.filter(k => k.waarschuwing && !overgeslagen.has(k.sleutel))) {
    mededelingen.push({ sleutels: [lezen.sleutel], stemming: "aandacht", afzender: lezen.van, tekst: "Let op: "+(lezen.van ? "je hebt een waarschuwing van "+lezen.van+" over " : "")+compact(lezen.titel)+". Het bericht staat klaar." });
  }
  for (const zending of dag.bezorging.filter(z => !overgeslagen.has(z.sleutel))) {
    if (zending.leverancier) mededelingen.push({
      sleutels: [zending.sleutel], tekst: "Bezorgupdate van "+zending.leverancier+": "+zending.status+".",
    });
  }
  return [...mededelingen, ...agenda.slice(1)];
}

export function dagBriefing(punten: Aandachtspunt[], dag: Dag, nu: Date, antwoord?: unknown) {
  const keuze = dagKeuze.safeParse(antwoord);
  const ids = keuze.success ? keuze.data : {
    acties: punten.map((_,i) => i+1), vandaag: dag.vandaag.slice(0,3).map((_,i)=>i+1),
    morgen: [] as number[], nieuws: dag.nieuws.length ? [1] : [], bezorging: dag.bezorging.length ? [1] : [],
  };
  if (antwoord !== undefined && !keuze.success) return null;
  const bronnen = { ...dag, acties: punten };
  for (const k of Object.keys(ids) as (keyof typeof ids)[]) {
    if (k === "tekst") continue;
    const arr = ids[k] as number[];
    if (new Set(arr).size !== arr.length || arr.some(i => i > (bronnen[k as keyof typeof bronnen] as { length: number }).length)) return null;
  }
  const regel = prioriteit(punten,nu);
  const tijdkritiek = punten.filter(p => p.dringend && (p.soort === "beantwoorden" || (p.termijn && p.termijn.slice(0,10) <= dag.dag)));
  const selectie = Array.from(new Set([
    ...(regel ? [regel.tijdslot,...regel.later] : []),
    ...tijdkritiek, ...ids.acties.map(i => punten[i-1]), ...punten.filter(p => p.dringend),
  ]));
  if (punten.length && !selectie.length) return null;
  const plan = eenvoudigVooruitzicht(selectie,nu);
  return { secties: plan?.secties ?? [] };
}
