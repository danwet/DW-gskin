"use client";

import { speelNotificatieGeluid } from "./geluid";
import { isSamSpraakBezig, leesSamAccount, speelSam } from "./sam-stem";
import { formuleerSamReactie, onthoudSamReactie, samMailFeiten, type SamContext } from "./sam-reactie";
import type { MailAssessment } from "./agent/types";
import type { SamHerinnering } from "./sam-bewaking";
import {hermesActief} from "./sam-hermes";
import {SETTINGS_KEY} from "./settings";
import {showSamHerinneringNotification} from "./desktop-notify";

type Melding = {context:SamContext; verplicht?: {regels:SamHerinnering[]; geldig:()=>boolean; afgerond:(geslaagd:boolean)=>void}};
const wachtrij: Melding[] = [];
const gemeldeMail = new Set<string>();
let actief: (Melding & { controller: AbortController; stop?: () => void }) | null = null;
let timer: number | undefined;
function isMac() { return typeof document !== "undefined" && document.documentElement.hasAttribute("data-gskin-desktop"); }
function verwerk() {
  if (actief || !wachtrij.length) return;
  if (isSamSpraakBezig()) {
    if (timer === undefined) timer = window.setTimeout(() => { timer = undefined; verwerk(); }, 250);
    return;
  }
  const taak = { ...wachtrij.shift()!, controller: new AbortController(), stop: undefined as (() => void) | undefined };
  actief = taak;
  let gemeld=false;
  const klaar = (geslaagd=false) => { if (actief === taak) { actief = null; taak.verplicht?.afgerond(geslaagd||gemeld); verwerk(); } };
  const verplicht=taak.verplicht;
  if(verplicht && (!hermesActief() || !verplicht.geldig())) { klaar(); return; }
  const terugval=verplicht?.regels.map(r=>r.tekst).join(" ");
  const valideer=(tekst:string) => verplicht?.regels.every(r=>tekst.toLowerCase().includes(r.naam.toLowerCase()) &&
    (r.soort!=="afval"||/aan de weg|buiten zetten|buiten te zetten/i.test(tekst)) &&
    (r.status!=="unknown"||/controleer|al betaald|check|nakijken/i.test(tekst)));
  if(verplicht && terugval) gemeld=showSamHerinneringNotification(terugval);
  // Reistijd/vertrektijd zijn meetwaarden: speel het exacte advies af en laat
  // een model niet opnieuw rekenen, vertraging verzinnen of privédata opslaan.
  const reis=verplicht?.regels.every(r=>r.soort==="reis")===true;
  void (reis?Promise.resolve(terugval??null):formuleerSamReactie(taak.context, taak.controller.signal)).then(antwoord => {
    if (actief !== taak || taak.controller.signal.aborted) return;
    const tekst=verplicht && (!antwoord || !valideer(antwoord) || verplicht.regels.some(r=>r.soort==="factuur"&&r.status==="unknown")) ? terugval : antwoord;
    if (!tekst) { if (tekst === null && taak.context.gebeurtenis === "nieuwe mail") speelNotificatieGeluid(); klaar(); return; }
    const start = () => {
      if (actief !== taak || taak.controller.signal.aborted) return;
      if(verplicht && (!hermesActief() || !verplicht.geldig())) { klaar(); return; }
      if (isSamSpraakBezig()) { window.setTimeout(start, 250); return; }
      // Do not transmit appointment names, addresses or current location to
      // Phonic. The local visual travel notification retains the full detail.
      const spraakFeiten=reis?verplicht!.regels.map(r=>r.tekst.replace(r.naam,"je volgende afspraak")).join(" "):tekst;
      taak.stop = speelSam(spraakFeiten, leesSamAccount(), (status,_,audio) => {
        if (status === "spreekt") {if(!reis&&audio?.uitgesproken)onthoudSamReactie(audio.uitgesproken, taak.context);}
        else klaar(status==="klaar");
      },{exact:reis});
    };
    start();
  }).catch(()=>klaar());
}
export function speelNieuweMailMelding(items: MailAssessment[]): void {
  if (!isMac()) { speelNotificatieGeluid(); return; }
  // De Mac-dashboardbriefing beoordeelt nieuwe actiebriefjes pas nadat de echte kaart bestaat.
  // Een vroege generieke mailmelding (ook unclassified) mag de voorbereide briefing niet inhalen.
  let focus=false;
  try {const instellingen=JSON.parse(localStorage.getItem(SETTINGS_KEY)??"{}");focus=instellingen.skin==="gskin2"||!instellingen.skin;} catch {focus=true;}
  const nieuw = items.filter(item => (!focus||!["reply_needed","action_needed","unclassified"].includes(item.classification))&&!gemeldeMail.has(item.sourceMessageId || item.conversationId));
  if (!nieuw.length) return;
  for (const item of nieuw) gemeldeMail.add(item.sourceMessageId || item.conversationId);
  wachtrij.push({context:{ gebeurtenis: "nieuwe mail", feiten: samMailFeiten(nieuw) }});
  verwerk();
}
export function speelAllesAfgehandeldMelding(ongelezen: MailAssessment[] = []): void {
  if (!isMac()) return;
  wachtrij.push({context:{ gebeurtenis: "laatste briefje afgehandeld", feiten: { briefjes: 0, ongelezen: samMailFeiten(ongelezen) } }});
  verwerk();
}
export function annuleerAllesAfgehandeldMelding(): void {
  for (let i = wachtrij.length - 1; i >= 0; i--) if (wachtrij[i].context.gebeurtenis === "laatste briefje afgehandeld") wachtrij.splice(i, 1);
  if (actief?.context.gebeurtenis === "laatste briefje afgehandeld") {
    actief.controller.abort(); actief.stop?.(); actief = null; verwerk();
  }
}

export function speelSamHerinneringen(regels:SamHerinnering[],geldig:()=>boolean,afgerond:(geslaagd:boolean)=>void) {
  if(!isMac()||!hermesActief()||!regels.length){afgerond(false);return;}
  wachtrij.push({context:{gebeurtenis:"tijdige herinnering",gevraagd:true,feiten:{herinneringen:regels.map(({sleutel,...r})=>r)}},
    verplicht:{regels,geldig,afgerond}});
  verwerk();
}
