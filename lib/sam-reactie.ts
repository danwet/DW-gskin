"use client";

import { hermesActief, leesHermesReactie, vraagHermes } from "./sam-hermes";
import { vraagLokaalMetStatus } from "./agent/lokaal-vooruitzicht";
import { leesSamReactie } from "./agent/spreektekst";
import { leesSamKarakter } from "./sam-karakter";
import type { MailAssessment } from "./agent/types";

const SLEUTEL = "gskin-sam-recente-reacties-v1";
const MAX = 12;
type Uitspraak = { tekst: string; situatie?: string };
let geheugen: Uitspraak[] | undefined;
function recent(): Uitspraak[] {
  if (!geheugen) {
    try {
      const data = JSON.parse(localStorage.getItem(SLEUTEL) ?? "[]");
      geheugen = Array.isArray(data) ? data.flatMap(v => typeof v === "string" ? [{ tekst: v }] : v && typeof v.tekst === "string" ? [{ tekst: v.tekst, situatie: typeof v.situatie === "string" ? v.situatie : undefined }] : []).slice(-MAX) : [];
    } catch { geheugen = []; }
  }
  return geheugen!;
}
const situatie = (context: SamContext) => JSON.stringify([context.gebeurtenis, context.feiten]);
export function onthoudSamReactie(tekst: string, context?: SamContext) {
  if (!tekst.trim()) return;
  geheugen = [...recent(), { tekst, situatie: context ? situatie(context) : undefined }].slice(-MAX);
  try { localStorage.setItem(SLEUTEL, JSON.stringify(geheugen)); } catch { /* sessiegeheugen blijft beschikbaar */ }
}

export type SamContext = { gebeurtenis: "nieuwe mail" | "laatste briefje afgehandeld" | "vraag naar actuele aandacht" | "tijdige herinnering"; feiten: Partial<ReturnType<typeof samMailFeiten>> & { briefjes?: number; klaargelegd?: object[]; ongelezen?: ReturnType<typeof samMailFeiten>; actueelOverzichtBeschikbaar?: boolean; herinneringen?: {soort:string;naam:string;datum:string;fase:string;status?:string;tekst:string}[] }; gevraagd?: boolean };
export function samMailFeiten(items: MailAssessment[]) {
  return { aantal: items.length, berichten: items.slice(0, 5).map(item => ({
    afzender: item.from.replace(/<[^>]*>|\S+@\S+/g, "").trim().slice(0, 100),
    onderwerp: item.subject.slice(0, 160), beoordeling: item.classification,
    aandacht: item.focusCorrectie ?? item.tier,
    actie: item.classification === "unclassified" ? undefined : item.nextAction?.slice(0, 150),
    reden: item.classification === "unclassified" ? undefined : item.priorityReason?.slice(0, 200),
  })) };
}
const vergelijk = (tekst: string) => tekst.toLocaleLowerCase("nl-NL").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function lijktOpEerdereReactie(tekst: string, eerder: string): boolean {
  const a = vergelijk(tekst);
  const b = vergelijk(eerder);
  if (a === b) return true;
  const woorden = new Set(a.split(" "));
  const andere = new Set(b.split(" "));
  const gedeeld = [...woorden].filter(woord => andere.has(woord)).length;
  if (gedeeld >= 5 && gedeeld / new Set([...woorden, ...andere]).size >= .72) return true;
  const zinnen = tekst.split(/[.!?]+/).map(vergelijk).filter(zin => zin.split(" ").length >= 5);
  return zinnen.some(zin => b.includes(zin));
}
function kloptBijContext(tekst: string, context: SamContext): boolean {
  const feiten = context.feiten;
  if (/\b(?:actie|afzender|onderwerp|beoordeling|reden):|^(?:hoi[, ]+)?sam(?:[,!]|\s)|\b(?:vorige melding|eerdere uitspraak|user-bericht|actuele feiten|invoer)\b/i.test(tekst)) return false;
  if (feiten.actueelOverzichtBeschikbaar === false && !/\b(?:nog niet|niet|geen)\b[^.!?]{0,80}\b(?:overzicht|ophalen|gegevens|actueel|zien|geladen)\b/i.test(tekst)) return false;
  if (tekst.split(/(?<=[.!?])\s+(?=[\p{Lu}])/u).length > 2) return false;
  if (context.gebeurtenis === "nieuwe mail" && /\bbriefje\b/i.test(tekst)) return false;
  const berichten = feiten.berichten ?? feiten.ongelezen?.berichten ?? [];
  const heeftActie = (feiten.briefjes ?? 0) > 0 || berichten.some(item => item.beoordeling === "action_needed" || item.beoordeling === "reply_needed");
  if (!heeftActie && /\b(?:moet(?:en)?|bevestig(?:en)?|beantwoord(?:en)?|betaal(?:en)?|reageer|reageren|verplicht|actie vereist)\b/i.test(tekst.replace(/\b(?:geen|niet|niets)\b[^.!?]{0,40}/gi, ""))) return false;
  if (/\b(?:ik|we)\s+(?:zal|zullen|ga|gaan|moet|moeten|kan)\b[^.!?]{0,80}\b(?:betalen|beantwoorden|versturen|bellen|controleren|omzetten|klaarleggen|maken)\b/i.test(tekst)) return false;
  if (feiten.briefjes === 0 && /\b(?:alles|alle (?:mail|berichten|e-mails)|berichten)\b[^.!?]{0,40}\b(?:beantwoord|gelezen|betaald|verwerkt|geregeld)\b/i.test(tekst)) return false;
  const namen = (feiten.berichten ?? feiten.ongelezen?.berichten ?? []).map(item => item.afzender).filter(Boolean);
  if (namen.length && /\b(?:mail|bericht|afspraak|nieuwsbrief)\w*\b/i.test(tekst) && !namen.some(naam => vergelijk(tekst).includes(vergelijk(naam)))) return false;
  const aantal = feiten.aantal ?? feiten.ongelezen?.aantal;
  if (aantal && /\b(?:geen|nul)\s+(?:nieuwe |ongelezen )?(?:e-mail|mail|bericht)/i.test(tekst)) return false;
  if (context.gebeurtenis === "nieuwe mail" && namen.length && !namen.some(naam => vergelijk(tekst).includes(vergelijk(naam)))) return false;
  return true;
}
export async function formuleerSamReactie(context: SamContext, signaal?: AbortSignal): Promise<string | null> {
  if (hermesActief()) {
    // Geen oude gebeurtenisscripts of verplicht afzenderpatroon: Hermes kiest zelf of het nieuws aandacht verdient.
    const antwoord = await vraagHermes("reactie", { gebeurtenis: context.gebeurtenis, feiten: context.feiten, gevraagd: !!context.gevraagd, vorm:"spraakfeiten",
      recenteFormuleringen: recent().slice(-3).map(v=>v.tekst.slice(0,280)) }, signaal);
    if (signaal?.aborted) return null;
    const tekst = leesHermesReactie(antwoord.waarde);
    return tekst === "" && context.gevraagd ? null : tekst;
  }
  const eerdere = recent();
  const recenteUitspraken = eerdere.filter(v => v.situatie === situatie(context)).map(v => v.tekst);
  for (let poging = 0; poging < 3; poging++) {
    if (signaal?.aborted) return null;
    const doel = context.gebeurtenis === "nieuwe mail"
      ? "Meld alleen de nieuw ontvangen mail en haar actuele beoordeling. Er is geen bevestiging dat hiervoor een briefje is gemaakt."
      : context.gebeurtenis === "laatste briefje afgehandeld"
        ? "Het laatste briefje is afgehandeld. Eventuele nog ongelezen berichten zijn aparte berichten. Voor informatieberichten is geen actie nodig."
        : "Daniel vraagt of er iets zijn aandacht nodig heeft. Beschrijf alleen de actuele briefjes en ongelezen berichten in deze invoer.";
    const invoer = JSON.stringify({ samReactie: context, doel, karakter: leesSamKarakter(), recenteUitspraken: poging ? recenteUitspraken.slice(-3) : recenteUitspraken, ...(poging ? { opnieuw: "De vorige poging was onbruikbaar. Schrijf één korte natuurlijke zin over alleen deze gebeurtenis. Gebruik andere woorden." } : {}) });
    const antwoord = await vraagLokaalMetStatus("ollama", invoer, fetch, signaal);
    const tekst = leesSamReactie(antwoord.waarde);
    if (signaal?.aborted || hermesActief()) return null;
    if (tekst === "" && !context.gevraagd) return "";
    if (tekst && kloptBijContext(tekst, context) && !eerdere.some(v => lijktOpEerdereReactie(tekst, v.tekst))) return tekst;
    if (!antwoord.waarde) break;
  }
  return null;
}
