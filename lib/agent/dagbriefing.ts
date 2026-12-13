import { z } from "zod/v4";
import type { CalendarEvent } from "../types";
import type { Task } from "../tasks/types";
import { dashboardDate, shiftDag } from "../tasks/day";
import type { MailAssessment } from "./types";
import { leesKandidaten } from "./lezen";
import { aandachtspunten, datumVooruitzicht, gelijkeFactuuracties, onzekereBetaling, eenvoudigVooruitzicht, prioriteit, type Aandachtspunt } from "./vooruitzicht";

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

export function dagContext(events: CalendarEvent[], morgen: CalendarEvent[], taken: Task[], items: MailAssessment[], klok: number) {
  const dag = dashboardDate(new Date(klok));
  const planning = (lijst: CalendarEvent[], datum: string) => [
    ...lijst.filter(e => !e.end || e.allDay || Date.parse(e.end) > klok).map(e => ({ titel: kort(e.title), afspraak: true, minuut: e.hour*60+e.minute })),
    ...taken.filter(t => !t.completed && t.dueDate === datum).map(t => ({
      titel: kort(t.title), afspraak: false, minuut: t.dueTime ? Number(t.dueTime.slice(0,2))*60+Number(t.dueTime.slice(3)) : 1440,
    })),
  ].filter(x => x.titel).sort((a,b) => Number(b.afspraak)-Number(a.afspraak) || a.minuut-b.minuut)
    .filter((x,i,a) => a.findIndex(y => y.titel === x.titel) === i).slice(0,10);
  const recent = (i: MailAssessment, dagen: number) => Date.parse(i.receivedAt) <= klok &&
    Date.parse(i.receivedAt) >= klok - dagen*86400000;
  const nieuws = nieuwsItems(items).filter(i => recent(i,3)).slice(0,5).map(i => ({
    van: kort(nieuwsbron(i)), titel: kort(i.subject),
  })).filter(n => n.titel);
  const bezorging = items.filter(i => i.shipment && recent(i,1) && !i.handledByUser)
    .sort((a,b) => Date.parse(b.receivedAt)-Date.parse(a.receivedAt))
    .filter((i,k,a) => a.findIndex(j => (j.shipment!.orderKey || j.shipment!.orderNumber) ===
      (i.shipment!.orderKey || i.shipment!.orderNumber)) === k)
    .map(i => kort(i.shipment!.supplier + " · " + i.shipment!.status)).slice(0,3);
  const lezen = leesKandidaten(items, klok).map(k => ({
    van: kort(nieuwsbron(k.item)), titel: kort(k.item.subject), wanneer: k.wanneer,
    reden: kort(k.item.priorityReason || ""),
    waarschuwing: /waarschuw/i.test(k.item.nextAction || ""),
  })).filter(k => k.titel);
  return { dag, vandaag: planning(events,dag), morgen: planning(morgen,shiftDag(dag,1)), nieuws, bezorging, lezen };
}

type Dag = ReturnType<typeof dagContext>;
const nummers = (max: number) => z.array(z.number().int().positive()).max(max);
export const dagKeuze = z.strictObject({
  acties: nummers(12), vandaag: nummers(3), morgen: nummers(1), nieuws: nummers(2), bezorging: nummers(1),
  // Spreektaal-samenvatting van de AI (voor de brief-bubbel en later spraak).
  // Optioneel, zodat een oud opgeslagen briefing zonder dit veld blijft werken.
  tekst: z.string().trim().min(1).max(700).optional(),
});
export function dagSchema(dag: Dag, aantal: number) {
  const bronnen = { ...dag, acties: { length: aantal } } as Record<string, unknown> & { acties: { length: number } };
  const properties: Record<string, unknown> = {};
  for (const [naam, veld] of Object.entries(dagKeuze.shape)) {
    if (naam === "tekst") continue;
    const n = (bronnen[naam] as { length: number }).length;
    const { type, maxItems } = z.toJSONSchema(veld as z.ZodType);
    properties[naam] = n ? { type, maxItems: Math.min(maxItems ?? n,n),
      items: { type:"integer", enum: Array.from({length:n},(_,i) => i+1) } } : { type:"array", const:[] };
  }
  properties.tekst = { type: "string", maxLength: 700 };
  return { type:"object", properties, required:Object.keys(properties), additionalProperties:false };
}

const samen = (waarden: string[]) => new Intl.ListFormat("nl-NL").format(waarden);

type Moment = Dag["vandaag"][number];
const gezamenlijk = (e: Moment) => e.afspraak &&
  /\b(?:muziekteam|teamdienst|repetitie|optreden|spelen met (?:het |mijn )?team|vergadering|overleg|sollicitatiegesprek|afspraak met)\b/i.test(e.titel);

function spreekTitel(titel: string) {
  return titel.replace(/^[‘’“”"']|[‘’“”"'.!]$/g,"").replace(/\s*[()]\s*/g," ").trim()
    .replace(/^(Afspraak|Teamoverleg|Vergadering|Repetitie|Overleg|Les|Optreden|Auto|Batterij|Planten|De|Een|Het)\b/, w => w.toLowerCase());
}

function afspraakZin(e: Moment, wanneer: "Vandaag" | "Morgen") {
  const titel = spreekTitel(e.titel);
  if (/^spelen (?:met (?:het |je )?)?muziekteam$/i.test(titel)) return wanneer+" speel je met het muziekteam.";
  if (/^(?:een )?(?:afspraak|vergadering|repetitie|optreden|les)\b/i.test(titel))
    return wanneer+" heb je een "+titel.replace(/^een /i,"")+".";
  if (/^(team)?overleg\b/i.test(titel)) return wanneer+" heb je "+titel+".";
  if (/^(?:auto wassen|planten water geven|.+ (?:vervangen|ophalen|bellen|afmaken|inleveren|wassen))$/i.test(titel))
    return wanneer+" wil je "+titel.replace(/^auto wassen$/,"de auto wassen")+".";
  return wanneer+" staat "+titel+" op je agenda.";
}

// Alleen de rol uit de bron gebruiken. Namen, bedragen en medische regels
// blijven op de kaart of in het document.
export function factuurRol(item: MailAssessment) {
  if (!item.invoice) return;
  const bron = [item.invoice.supplier,item.from,item.subject,item.shortSubject,item.nextAction].join(" ");
  if (/\b(?:tandarts(?:en)?(?:praktijk|factu(?:ur|ren))?|tandheelkund(?:e|ig centrum))\b/i.test(bron)) return "de tandarts";
}

function actieZin(punten: Aandachtspunt[], origineel: string) {
  const p = punten[0];
  const factuur = p.item.invoice;
  if (!factuur || p.item.payment || (!onzekereBetaling(p) && p.soort !== "betalen")) return origineel;
  const groep = gelijkeFactuuracties(punten).find(g => g.includes(p));
  const rol = factuurRol(p.item);
  const partij = rol || factuur.supplier || p.item.from;
  const termijn = !rol && p.termijn ? " uiterlijk "+datumVooruitzicht(p.termijn) : "";
  const wat = groep ? (groep.length === 2 ? "twee" : groep.length)+" facturen" : "een factuur";
  const van = partij ? " van "+partij : "";
  if (p.soort === "betalen") return "Je moet "+(termijn ? termijn.trim()+" " : "nog ")+wat+van+" betalen.";
  return "Kijk"+termijn+" even of je "+(groep ? "de "+wat : "de factuur")+van+" al hebt betaald.";
}

function klaarVoorJe(punten: Aandachtspunt[]) {
  const eerste = punten[0];
  if (!eerste) return "";
  if (eerste.soort === "beantwoorden") {
    return eerste.item.draftReply?.trim() && !eerste.item.sentAt
      ? "Je conceptantwoord staat hieronder klaar. Je kunt het nog aanpassen voordat je het verstuurt."
      : "Ik heb de mail hieronder voor je klaargezet, zodat je direct kunt reageren.";
  }
  if (!eerste.item.invoice || !(onzekereBetaling(eerste) || eerste.soort === "betalen")) return "";
  const groep = gelijkeFactuuracties(punten).find(g => g.includes(eerste));
  return "Ik heb "+(groep ? "ze" : "die")+" hieronder voor je klaargezet.";
}

/** De kern van een onderwerp, zonder datums, weekdagen en opvulwoorden. */
function leesKern(titel: string) {
  return titel
    .replace(/^(?:re|fwd|fw)\s*:\s*/i, "")
    .replace(/\b(?:dv|v\.d\.)\b/gi, " ")
    .replace(/\b(?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)\b/gi, " ")
    .replace(/\b\d{1,2}\s+(?:januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)\b(?:\s+\d{2,4})?/gi, " ")
    .replace(/\b\d{1,2}[-/]\d{1,2}(?:[-/]\d{2,4})?\b/g, " ")
    .replace(/\s+/g, " ").trim()
    .replace(/^(?:uitwerking|update|informatie|nieuws|bericht|mail|overzicht)\s+/i, "")
    .trim().toLowerCase();
}

/** "Jan heeft ook een mail gestuurd met de liederen voor morgen." */
function leesZin(lezen: Dag["lezen"][number]) {
  // Een waarschuwing (bv. mislukte deployment): gebruik de door het model zelf
  // geschreven Nederlandse reden, zodat de brief hem noemt zonder losse template.
  if (lezen.waarschuwing && lezen.reden) {
    const reden = lezen.reden.replace(/^./, c => c.toLowerCase());
    return "Let op: " + reden + (lezen.van ? " (" + lezen.van + ")" : "") + ". Ik heb het bericht klaargezet.";
  }
  const kern = leesKern(lezen.titel) || lezen.titel.toLowerCase();
  const metLidwoord = /^(?:de|het|een|je|jouw|mijn|uw|ons|onze)\b/i.test(kern) ? kern : "de " + kern;
  const voor = lezen.wanneer === "morgen" || lezen.wanneer === "vandaag" ? " voor " + lezen.wanneer : "";
  return lezen.van
    ? lezen.van + " heeft ook een mail gestuurd met " + metLidwoord + voor + "."
    : "Er is ook een mail met " + metLidwoord + voor + ".";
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
  const tekst: string[] = [];
  const gekozen = ids.vandaag.map(i => dag.vandaag[i-1]);
  const vandaag = gekozen.find(gezamenlijk) ?? dag.vandaag.find(gezamenlijk) ??
    gekozen.find(e => e.afspraak) ?? dag.vandaag.find(e => e.afspraak);
  const morgen = dag.morgen.find(gezamenlijk) ?? dag.morgen[ids.morgen[0]-1];
  const direct = regel || tijdkritiek.length > 0;
  let actie = plan?.samenvatting;
  if (plan && !regel) {
    const eerste = selectie[0];
    const overige = selectie.slice(1);
    if (eerste.soort === "beantwoorden" && overige[0]?.item.invoice) {
      actie = eenvoudigVooruitzicht([eerste],nu)!.samenvatting + " " +
        actieZin(overige,eenvoudigVooruitzicht(overige,nu)!.samenvatting);
    } else actie = actieZin(selectie,plan.samenvatting);
  }
  if (actie && direct) tekst.push(actie);
  if (vandaag && (gezamenlijk(vandaag) || !morgen || !gezamenlijk(morgen) || !/wassen|vervangen|stofzuigen|afwassen|opruimen/i.test(vandaag.titel))) tekst.push(afspraakZin(vandaag,"Vandaag"));
  if (morgen?.afspraak) tekst.push(afspraakZin(morgen,"Morgen"));
  if (actie && !direct) tekst.push(actie);
  if (!vandaag && !morgen?.afspraak && !direct) {
    const taken = gekozen.filter(e => !e.afspraak).slice(0,2);
    if (taken.length) tekst.push("Vandaag wil je "+samen(taken.map(t => spreekTitel(t.titel)))+".");
  }
  if (ids.bezorging.length) tekst.push("Er is een bezorgupdate van " + dag.bezorging[ids.bezorging[0]-1] + ".");
  // Elke "Even lezen"-mail die vandaag of morgen speelt hoort in de briefing, ook
  // als het model hem niet noemt. Waarschuwingen (bv. mislukte deployment) eerst,
  // zodat een nieuwe waarschuwing altijd genoemd wordt. Na de gebeurtenis valt de
  // mail hier vanzelf weg.
  const leesVolgorde = [...dag.lezen].sort((a, b) => Number(b.waarschuwing) - Number(a.waarschuwing));
  for (const k of leesVolgorde) {
    if (tekst.length >= 4) break;
    const kern = leesKern(k.titel);
    const alBenoemd = kern.length > 3 && tekst.join(" ").toLowerCase().includes(kern);
    if (!alBenoemd) tekst.push(leesZin(k));
  }
  if (ids.nieuws.length && tekst.length < 3) {
    const n = dag.nieuws[ids.nieuws[0]-1];
    const titel = spreekTitel(n.titel)
      .replace(/^(Kerst|Kerk)diensten bij (?:de )?baptistengemeente\b.*$/i, (_, soort: string) => soort.toLowerCase()+"diensten")
      .replace(/[.!?]+$/, "");
    tekst.push(n.van && !titel.includes(n.van) ? n.van+" heeft nieuws over "+titel+"." : "Er is nieuws over "+titel+".");
  }
  const klaar = klaarVoorJe(selectie);
  // Houd de verwijzing direct bij de bijbehorende actie, ook als er nieuws volgt.
  if (klaar && actie) {
    const positie = tekst.indexOf(actie);
    if (positie >= 0) tekst[positie] += " "+klaar;
  }
  const fragmenten = tekst.slice(0,4);
  // Voorkeur: de spreektaal-samenvatting die het model zelf schreef. Alleen als
  // die ontbreekt of onbruikbaar is, valt de brief terug op de vaste zinnen.
  const gesproken = bruikbareSpreektaal(ids.tekst);
  const samenvatting = gesproken ?? fragmenten.join(" ");
  return (gesproken || fragmenten.length) ? { secties: plan?.secties ?? [], samenvatting } : null;
}

/** Keurt de door het model geschreven spreektaal-samenvatting. */
function bruikbareSpreektaal(tekst: unknown): string | null {
  if (typeof tekst !== "string") return null;
  const schoon = tekst.trim();
  if (schoon.length < 12 || schoon.length > 700) return null;
  if (/[{}<>]|https?:\/\//.test(schoon)) return null;
  return schoon;
}
