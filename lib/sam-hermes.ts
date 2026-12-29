import { SETTINGS_KEY } from "./settings";
import { leesSamKarakter } from "./sam-karakter";
import type { MailAssessment } from "./agent/types";
import type { CalendarEvent, WeatherNow } from "./types";
import { weerVoorSam } from "./weather";
import type { Task } from "./tasks/types";
import { nieuwsbron } from "./agent/dagbriefing";
import { afspraakNogActueel, briefingDag, briefingDatum } from "./agent/briefing-vandaag";
import { shiftDag } from "./tasks/day";
import { bereidHermesTijden,verwerkHermesTijden } from "./hermes-tijd";
import { betaaltermijnen } from "./sam-bewaking";
import type { AfvalAfspraak } from "./afvalkalender";
import type { LokaalAntwoord } from "./agent/lokaal-vooruitzicht";

export type HermesStatus = { beschikbaar: boolean; geïnstalleerd: boolean; modelBeschikbaar: boolean; model: string; context: number; melding: string };
export type HermesSnapshot = {
  dag: string; mail: object[]; agenda: object[]; taken: object[]; facturen?: object[]; afval?: object[]; weer?: ReturnType<typeof weerVoorSam>[];
  mailBeschikbaar?: boolean; agendaBeschikbaar?: boolean; takenBeschikbaar?: boolean; facturenBeschikbaar?: boolean; afvalBeschikbaar?: boolean; weerBeschikbaar?: boolean;
};
const compacteAgenda = (events:CalendarEvent[], dag:string) => events.slice(0,40).map(e => ({titel:e.title.slice(0,160),datum:dag,start:e.start,einde:e.end,uur:e.hour,minuut:e.minute,heleDag:e.allDay}));
const compacteTaken = (taken:Task[]) => taken.slice().sort((a,b)=>Number(a.completed)-Number(b.completed)).slice(0,60).map(t => ({id:t.id,titel:t.title.slice(0,160),datum:t.dueDate,tijd:t.dueTime,afgehandeld:t.completed}));
export function maakHermesSnapshot(dag:string, items:MailAssessment[], events:CalendarEvent[], taken:Task[], beschikbaar?: {mail?:boolean;agenda?:boolean;taken?:boolean;afval?:AfvalAfspraak[]|null;morgen?:CalendarEvent[];weather?:WeatherNow|null}):HermesSnapshot {
  const weer=weerVoorSam(beschikbaar?.weather);
  return {dag,mail:items.filter(i => !i.archivedAt && !i.savedAt && !i.handledAt && !i.handledByUser).slice(0,40).map(i => ({
    id:i.conversationId, afzender:nieuwsbron(i), onderwerp:i.subject.slice(0,160), beoordeling:i.classification,
    prioriteit:i.tier, actie:i.nextAction?.slice(0,180), reden:i.priorityReason?.slice(0,180), deadline:i.invoice?.dueDate ?? (i.deadlineIsEstimate?undefined:i.deadline),
    factuur:!!i.invoice,betaald:!!i.paidAt,incasso:!!i.incasso,betaalstatus:i.invoice?.paymentStatus, ontvangen:i.receivedAt,
  })),agenda:[...compacteAgenda(events,dag),...compacteAgenda(beschikbaar?.morgen??[],shiftDag(dag,1))].slice(0,40),taken:compacteTaken(taken),
    facturen:betaaltermijnen(items,new Date()).slice(0,60).map(({sleutel,...factuur})=>factuur),
    afval:beschikbaar?.afval?.slice(0,20).map(({datum,bak,label})=>({datum,bak,label}))??[],
    mailBeschikbaar:beschikbaar?.mail??true,agendaBeschikbaar:beschikbaar?.agenda??true,takenBeschikbaar:beschikbaar?.taken??true,
    facturenBeschikbaar:beschikbaar?.mail??true,afvalBeschikbaar:Array.isArray(beschikbaar?.afval),...(beschikbaar?.weather!==undefined?{weer:weer?[weer]:[],weerBeschikbaar:!!weer}:{})};
}
// Alleen enkele expliciet gevoerde proefgesprekbeurten in RAM, geen oude snapshots.
const proefGesprekken = new Map<string,{vraag:string;antwoord:string}[]>();
const lopendeHermesVragen = new Set<AbortController>();
export function annuleerHermesVragen() { for (const controller of lopendeHermesVragen) controller.abort(); lopendeHermesVragen.clear(); }
type BewaardeSnapshot = { account: string; moment: number; snapshot: HermesSnapshot };
let laatste: BewaardeSnapshot | undefined;
let basis: BewaardeSnapshot | undefined;
export function zetHermesBasisSnapshot(account: string | undefined, snapshot: HermesSnapshot | undefined) {
  basis = account && snapshot ? {account,snapshot,moment:Date.now()} : undefined;
}
const vers = (s:BewaardeSnapshot|undefined, account:string) => s?.account===account && Date.now()-s.moment<120000 ? s.snapshot : undefined;
async function actualiseerBronnen(snapshot:HermesSnapshot, gevraagd:boolean, verstuur:typeof fetch, signaal:AbortSignal) {
  const haal = async (url:string) => {
    try {
      const r=await verstuur(url,{cache:"no-store",credentials:"same-origin",signal:AbortSignal.any([signaal,AbortSignal.timeout(15000)])});
      return r.ok ? await r.json() : null;
    } catch { return null; }
  };
  const [agenda,taken]=await Promise.all([
    gevraagd || snapshot.agendaBeschikbaar===false ? haal("/api/calendar/status?timeZone=Europe%2FAmsterdam") : null,
    gevraagd || snapshot.takenBeschikbaar===false ? haal("/api/tasks") : null,
  ]);
  if (agenda && !agenda.error && Array.isArray(agenda.events)) {
    const dag=briefingDag();
    snapshot={...snapshot,dag,agenda:[...compacteAgenda(agenda.events,dag),...compacteAgenda(Array.isArray(agenda.tomorrowEvents)?agenda.tomorrowEvents:[],shiftDag(dag,1))].slice(0,40),agendaBeschikbaar:true};
  }
  if (taken && Array.isArray(taken.tasks) && !taken.error) snapshot={...snapshot,taken:compacteTaken(taken.tasks),takenBeschikbaar:true};
  return snapshot;
}
/** Alleen het gesproken dagoverzicht, nooit de algemene agent of een expliciete vraag over later. */
export function dagbriefingSnapshot(snapshot: HermesSnapshot, nu = new Date()): HermesSnapshot {
  const dag = briefingDag(nu);
  const agenda=snapshot.agenda.filter(item => {
    const a=item as Record<string,unknown>;
    return typeof a.titel==="string" && afspraakNogActueel({titel:a.titel,datum:typeof a.datum==="string"?a.datum:snapshot.dag,start:a.start,einde:a.einde,heleDag:a.heleDag,uur:a.uur,minuut:a.minuut},dag,nu.getTime());
  });
  const taken=snapshot.taken.filter(item=>{const t=item as Record<string,unknown>;return t.datum===dag && t.afgehandeld===false;});
  const mail=snapshot.mail.filter(item=>{
    const m=item as Record<string,unknown>,termijn=briefingDatum(m.deadline);
    if(m.factuur||m.betaalstatus) return !!termijn&&termijn<=dag&&!m.betaald&&!m.incasso&&m.betaalstatus!=="paid_confirmed";
    return !termijn||termijn<=dag;
  });
  const facturen=snapshot.facturen?.filter(item=>{const f=item as Record<string,unknown>,datum=briefingDatum(f.vervalt);return !!datum&&datum<=dag;});
  const afval=snapshot.afval?.filter(item=>(item as Record<string,unknown>).datum===dag);
  return {...snapshot,dag,agenda,taken,mail,facturen,afval};
}
export function zetHermesSnapshot(account: string | undefined, snapshot: HermesSnapshot | undefined) {
  laatste = account && snapshot ? { account, snapshot, moment: Date.now() } : undefined;
}
/** RAM-only: Phonic asks for a small category from this cache, never refreshes APIs. */
export function leesHermesMomentopname(account:string):HermesSnapshot|undefined{
  const d=vers(laatste,account),b=vers(basis,account);
  if(!d&&!b)return undefined;
  if(!b)return d;if(!d)return b;
  return {...d,...b,...(d.takenBeschikbaar===true?{taken:d.taken,takenBeschikbaar:true}:{})};
}
export function hermesActief(): boolean {
  if (typeof document === "undefined" || !document.documentElement.hasAttribute("data-gskin-desktop")) return false;
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}").hermesAan === true; } catch { return false; }
}
/** Hermes bepaalt haar eigen antwoordlengte; alleen het transportformaat wordt gecontroleerd. */
export function leesHermesReactie(waarde: unknown): string | null {
  if (!waarde || typeof waarde !== "object" || !("tekst" in waarde) || typeof waarde.tekst !== "string") return null;
  const tekst = waarde.tekst.trim();
  return tekst.toUpperCase() === "STIL" ? "" : tekst;
}
export async function leesHermesStatus(signaal?: AbortSignal): Promise<HermesStatus> {
  const r = await fetch("/native/hermes/status", {cache:"no-store", credentials:"same-origin", signal:signaal});
  if (!r.ok) throw new Error("Hermes-status niet bereikbaar");
  return r.json();
}
export async function vraagHermes(soort: "reactie" | "structuur", invoer: unknown, signaal?: AbortSignal, verstuur = fetch, reserve?: {account?:string;snapshot:HermesSnapshot}): Promise<LokaalAntwoord> {
  if (!hermesActief()) return {waarde:null, reden:"Hermes is uitgeschakeld"};
  const account=reserve?.account ?? basis?.account ?? laatste?.account;
  if (!account) return {waarde:null, reden:"Wacht op de lokale Focus-accountcontext"};
  const dashboard=vers(laatste,account), algemeen=vers(basis,account);
  // Gebruik de algemene bron (ook buiten het dashboard) en de specifiek geladen taken.
  let snapshot:HermesSnapshot={dag:new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Amsterdam"}),mail:[],agenda:[],taken:[],facturen:[],afval:[],mailBeschikbaar:false,agendaBeschikbaar:false,takenBeschikbaar:false,facturenBeschikbaar:false,afvalBeschikbaar:false};
  if (dashboard) snapshot={...snapshot,...dashboard,agendaBeschikbaar:dashboard.agendaBeschikbaar??true,takenBeschikbaar:dashboard.takenBeschikbaar??true,mailBeschikbaar:dashboard.mailBeschikbaar??true};
  if (algemeen) snapshot={...snapshot,...algemeen,...(dashboard && dashboard.takenBeschikbaar!==false ? {taken:dashboard.taken,takenBeschikbaar:true} : {})};
  if (reserve?.account===account && !algemeen) snapshot={...snapshot,...reserve.snapshot,...(dashboard && dashboard.takenBeschikbaar!==false ? {taken:dashboard.taken,takenBeschikbaar:true} : {})};
  const controller = new AbortController(); lopendeHermesVragen.add(controller);
  try {
    const deadline = AbortSignal.timeout(180000);
    const gecombineerd=AbortSignal.any([controller.signal,deadline,...(signaal ? [signaal] : [])]);
    const direct=soort==="reactie" && !!invoer && typeof invoer==="object" && "gevraagd" in invoer && invoer.gevraagd===true && (!("gebeurtenis" in invoer)||invoer.gebeurtenis!=="tijdige herinnering");
    const dagbriefing=soort==="reactie"&&!!invoer&&typeof invoer==="object"&&"gebeurtenis" in invoer&&["actueel dashboard","vraag naar actuele aandacht"].includes(String(invoer.gebeurtenis));
    const actieBriefje=soort==="reactie"&&!!invoer&&typeof invoer==="object"&&"gebeurtenis" in invoer&&invoer.gebeurtenis==="nieuw actiebriefje";
    // Iedere afzonderlijke verwerking krijgt de volledige laatst opgeslagen
    // gebruikerswerkafspraken, niet alleen geselecteerde kopjes of oude memory.
    const afsprakenAanvraag=(async()=>{
      try {
        const r=await verstuur("/api/persoonlijke-instructies",{cache:"no-store",credentials:"same-origin",signal:AbortSignal.any([gecombineerd,AbortSignal.timeout(15000)])});
        if(!r.ok)return null;
        const data=await r.json();
        return typeof data?.werkafspraken==="string"&&data.werkafspraken.length<=60000?data.werkafspraken:null;
      }catch{return null;}
    })();
    if(actieBriefje) snapshot={dag:snapshot.dag,mail:[],agenda:[],taken:[],facturen:[],afval:[],mailBeschikbaar:false,agendaBeschikbaar:false,takenBeschikbaar:false,facturenBeschikbaar:false,afvalBeschikbaar:false};
    else if (soort==="reactie") snapshot=await actualiseerBronnen(snapshot,direct,verstuur,gecombineerd);
    if(dagbriefing) snapshot=dagbriefingSnapshot(snapshot);
    const werkafspraken=await afsprakenAanvraag;
    gecombineerd.throwIfAborted();
    if(werkafspraken===null)return {waarde:null,reden:"De actuele persoonlijke werkafspraken konden niet worden geladen."};
    if (!hermesActief() || (basis && basis.account!==account)) return {waarde:null,reden:"Hermes-accountcontext gewijzigd"};
    const tijdContext=soort==="reactie"&&!actieBriefje?bereidHermesTijden(snapshot):null;
    const proef=soort==="reactie"&&invoer&&typeof invoer==="object"&&"gebeurtenis" in invoer&&invoer.gebeurtenis==="directe gebruikersvraag"&&"vraag" in invoer&&typeof invoer.vraag==="string"?invoer.vraag:null;
    const actueleInvoer=proef&&typeof invoer==="object"?{...invoer,recenteGesprek:proefGesprekken.get(account)??[]}:invoer;
    const r = await verstuur("/native/hermes/vraag", {
      method:"POST", redirect:"error", credentials:"same-origin", referrerPolicy:"no-referrer", cache:"no-store",
      signal:gecombineerd,
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({soort, account, invoer:actueleInvoer, karakter:leesSamKarakter(),werkafspraken,
        snapshot:tijdContext?.snapshot ?? null}),
    });
    const data = await r.json().catch(()=>null);
    if (!r.ok) return {waarde:null, reden:data?.error ?? `Hermes gaf HTTP ${r.status}`};
    if (!hermesActief() || controller.signal.aborted || signaal?.aborted) return {waarde:null, reden:"Hermes-aanvraag geannuleerd"};
    const waarde = tijdContext && typeof data?.waarde?.tekst==="string"
      ? {...data.waarde,tekst:verwerkHermesTijden(data.waarde.tekst,tijdContext.refs,snapshot.dag,invoer)} : data?.waarde;
    if(proef&&typeof waarde?.tekst==="string"&&waarde.tekst.trim()){
      proefGesprekken.set(account,[...(proefGesprekken.get(account)??[]),{vraag:proef.slice(0,350),antwoord:waarde.tekst.slice(0,650)}].slice(-3));
      if(proefGesprekken.size>4)proefGesprekken.delete(proefGesprekken.keys().next().value!);
    }
    return {waarde:waarde ?? null, reden:waarde == null ? "Hermes gaf geen bruikbaar antwoord" : undefined};
  } catch (e) {
    return {waarde:null, reden:controller.signal.aborted ? "Hermes-aanvraag geannuleerd" : e instanceof Error && e.name === "TimeoutError" ? "Hermes reageerde te laat" : "Hermes lokaal onbereikbaar"};
  } finally { lopendeHermesVragen.delete(controller); }
}
