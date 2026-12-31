"use client";

import { speelNotificatieGeluid } from "./geluid";
import { isSamAudioSpelend, isSamSpraakBezig, leesSamAccount, speelSam } from "./sam-stem";
import { formuleerSamReactie, onthoudSamReactie, samMailFeiten, type SamContext } from "./sam-reactie";
import type { MailAssessment } from "./agent/types";
import type { SamHerinnering } from "./sam-bewaking";
import {hermesActief,leesHermesMomentopname} from "./sam-hermes";
import {SETTINGS_KEY} from "./settings";
import {leesPhonicConfig,phonicPost,leesPhonicState,zetPhonicState} from "./phonic-live";
import {leesSamKarakter} from "./sam-karakter";
import {registreerOchtend,ochtendWacht,ochtendDatum,ochtendGehoord,bereidOchtendbriefing,ochtendPlanFeiten,bundelOchtendDelen,spreekVandaag,type OchtendPlan,type OchtendDeel} from "./ochtendbriefing";
import {bedienKaartMetHermes} from "./gev/kaart-bediening";
import {haalKaartlaag} from "./gev/focus-layer-data";
import {geldigeFileKaartId,fileBronPlaatsen,geldigeNieuwsKaartKop} from "./specialist-monitor";
import {zetPhonicDagAccount,phonicDagStil,phonicDagPauze,abonneerPhonicDag,leesPhonicDag,verversPhonicDag} from "./phonic-dagstatus";
import {showSamHerinneringNotification} from "./desktop-notify";
import {wachtendSpraaksignaal} from "./speaker-aandacht";
import {beginAandacht,bevestigAandacht,eindeAandacht,aandachtToegestaan,behoudActueleAandacht,type AandachtBatch} from "./sam-aandacht-gesprek";

type Onderzoeksresultaat={id:string;assignmentId?:string;assignmentProductChoice?:string;tekst:string;bron?:string;kaart_id?:string;kaart_plaatsen?:string[];kaart_nieuws_kop?:string;maxLeeftijdMs?:number;verlopenTekst?:string;voorbereid?:(signal:AbortSignal)=>Promise<void|string>;na?:(signal:AbortSignal)=>Promise<void>};
const onderzoekIds=new Set<string>();
type Melding = {voorbereideAandachtTekst?:string;busyRetry?:boolean;owedId?:string;onderzoek?:Onderzoeksresultaat;account:string; moment:number; mailIds?:string[]; context:SamContext; verplicht?: {regels:SamHerinnering[]; refresh?:()=>SamHerinnering[]; geldig:()=>boolean; afgerond:(geslaagd:boolean,onderbroken?:boolean)=>void}};
const wachtrij: Melding[] = [];
const bewaard:Melding[]=[];
// Keep explicit research owed until successful playback. Only confirmed
// public text is persisted; screen/work-route details stay in memory.
type OwedRecord={id:string;assignmentId?:string;assignmentProductChoice?:string;moment:number;bron:string;tekst:string;verlopenTekst?:string;maxLeeftijdMs?:number};
const failedResearch:Melding[]=[];
const owedKey=(account:string)=>"gskin-sam-owed-research:"+account.trim().toLowerCase();
function readOwed(account:string):OwedRecord[]{try{const rows=JSON.parse(localStorage.getItem(owedKey(account))??"[]");return Array.isArray(rows)?rows.filter(r=>typeof r?.id==="string"&&typeof r?.moment==="number"&&typeof r?.bron==="string"&&typeof r?.tekst==="string"&&r.tekst.length<=1200).slice(-100):[];}catch{return [];}}
function writeOwed(account:string,rows:OwedRecord[]){try{localStorage.setItem(owedKey(account),JSON.stringify(rows));}catch{/* In-memory obligation remains. */}}
function rememberOwed(account:string,r:Onderzoeksresultaat,moment:number){const id=globalThis.crypto?.randomUUID?.()??moment+":"+r.id;const bron=r.bron??"onderzoek";const publicText=["web","nieuws","verkeer","weer"].includes(bron);const rows=readOwed(account);
  rows.push({id,assignmentId:r.assignmentId&&/^[a-f0-9]{32}$/.test(r.assignmentId)?r.assignmentId:undefined,assignmentProductChoice:typeof r.assignmentProductChoice==="string"&&/^[a-f0-9]{32}$/.test(r.assignmentProductChoice)?r.assignmentProductChoice:undefined,moment,bron,tekst:publicText?r.tekst.slice(0,1200):"Ik had een onderzoeksresultaat voor je dat nog niet hoorbaar is afgeleverd. Vraag mij zo nodig om het opnieuw op te halen.",verlopenTekst:publicText?r.verlopenTekst:undefined,maxLeeftijdMs:r.maxLeeftijdMs});
  if(rows.length>100){const dropped=rows.splice(0,rows.length-99);rows.unshift({id:"older:"+dropped[0].moment,moment:dropped[0].moment,bron:"onderzoek",tekst:"Er zijn oudere onderzoeksresultaten waarvan ik de terugkoppeling nog niet kon afleveren."});}
  writeOwed(account,rows);return id;
}
function forgetOwed(t:Melding){if(t.owedId)writeOwed(t.account,readOwed(t.account).filter(r=>r.id!==t.owedId));}
function restoredOwed(account:string):Melding[]{return readOwed(account).map(r=>({account,owedId:r.id,moment:r.moment,onderzoek:{id:"owed:"+r.id,assignmentId:typeof r.assignmentId==="string"&&/^[a-f0-9]{32}$/.test(r.assignmentId)?r.assignmentId:undefined,assignmentProductChoice:typeof r.assignmentProductChoice==="string"&&/^[a-f0-9]{32}$/.test(r.assignmentProductChoice)?r.assignmentProductChoice:undefined,bron:r.bron,tekst:r.tekst,maxLeeftijdMs:r.maxLeeftijdMs,verlopenTekst:r.verlopenTekst},context:{gebeurtenis:"vraag naar actuele aandacht",feiten:{}}}));}
function retryResearch(){if(failedResearch.length)wachtrij.unshift(...failedResearch.splice(0));}

let aanbodGedaan=false,goedkeuring=false,aanbodPogingen=0,aanbodVroegst=0;
let aandacht:AandachtBatch|null=null,catchupSpontaan=false;
function herstelAanbod(account:string,epoch:number){
  if(owner!==account||lockEpoch!==epoch||locked||goedkeuring||aanbodPogingen>=3)return;
  aanbodGedaan=false;aanbodVroegst=Date.now()+3000;
  window.setTimeout(()=>{if(owner===account&&lockEpoch===epoch&&!locked)verwerk();},3000);
}
let ochtendVoorbereiding:{account:string;dag:string;controller:AbortController;belofte:Promise<OchtendPlan>;plan?:OchtendPlan;klaar?:number}|undefined;
function annuleerOchtendVoorbereiding(){ochtendVoorbereiding?.controller.abort();ochtendVoorbereiding=undefined;}
function startOchtendVoorbereiding(vers=false){
  if(!ochtendActueel()||!schermKnown||schermLocked)return undefined;
  const account=owner,dag=ochtendDatum(),oud=ochtendVoorbereiding;
  if(oud?.account===account&&oud.dag===dag&&(!vers||!oud.klaar||Date.now()-oud.klaar<120_000))return oud;
  annuleerOchtendVoorbereiding();const controller=new AbortController();
  const taak:{account:string;dag:string;controller:AbortController;belofte:Promise<OchtendPlan>;plan?:OchtendPlan;klaar?:number}={account,dag,controller,belofte:Promise.resolve({tekst:"",delen:[]})};
  ochtendVoorbereiding=taak;
  taak.belofte=bereidOchtendbriefing(account,controller.signal).catch(()=>controller.signal.aborted?{tekst:"",delen:[]}:ochtendPlanFeiten(leesHermesMomentopname(account),null,null)).then(plan=>{
    if(ochtendVoorbereiding===taak&&!controller.signal.aborted&&owner===account){taak.plan=plan;taak.klaar=Date.now();queueMicrotask(verwerk);}
    return plan;
  });return taak;
}
const gemeldeMail = new Set<string>();
type ActieveMelding=Melding & {controller:AbortController;stop?:()=>void;stopFile?:()=>void};
let actief:ActieveMelding|null=null;
let timer: number | undefined;
let locked=true, owner="", lockEpoch=0, catchup=false, lockKnown=false;
let schermLocked=true,schermKnown=false,muted=false,muteKnown=false,muteVersion=0;
let muteSerial:Promise<void>=Promise.resolve();
let muteAandacht=false,muteAandachtTimer:number|undefined;
let muteAandachtSleutels:readonly string[]=[];
const muteListeners=new Set<()=>void>();
const muteKey=(account:string)=>"gskin-sam-mute:"+account.trim().toLowerCase();
// A pending interruption is deliberately not a saved task or transcript.
// One owner-local marker survives restart for seven days; only the real call
// callback or a conscious user choice clears it earlier.
type Onderbroken={moment:number;task:boolean;remote:boolean;waiting:boolean;offered:boolean};
let onderbroken:Onderbroken|null=null;
const onderbrokenKey=(account:string)=>"gskin-sam-onderbroken:"+account.trim().toLowerCase();
const geldigOnderbroken=(p:Onderbroken|null)=>!!p&&p.moment<=Date.now()&&Date.now()-p.moment<7*86400000;
function leesOnderbroken(account:string):Onderbroken|null{try{const p=JSON.parse(localStorage.getItem(onderbrokenKey(account))??"null");return p&&typeof p.moment==="number"&&Number.isFinite(p.moment)&&typeof p.task==="boolean"&&typeof p.remote==="boolean"&&typeof p.waiting==="boolean"&&typeof p.offered==="boolean"&&geldigOnderbroken(p)?{moment:p.moment,task:p.task,remote:p.remote,waiting:p.waiting,offered:p.offered}:null;}catch{return null;}}
function bewaarOnderbroken(p:Onderbroken|null){onderbroken=p;if(owner)try{if(p)localStorage.setItem(onderbrokenKey(owner),JSON.stringify(p));else localStorage.removeItem(onderbrokenKey(owner));}catch{}meldMute();}
export const leesOnderbrokenGesprek=()=>geldigOnderbroken(onderbroken);
export function sluitOnderbrokenGesprek(account:string){if(account.trim().toLowerCase()===owner.trim().toLowerCase()&&onderbroken){bewaarOnderbroken(null);verversMuteAandacht();}}
// A remote-origin interruption is only visual until an actual local action.
export function lokaalGesprekAandacht(account:string){if(account.trim().toLowerCase()===owner.trim().toLowerCase()&&onderbroken?.remote){bewaarOnderbroken({...onderbroken,remote:false});verversMuteAandacht();}}

export const leesSamMute=()=>muted;
export const leesSamMuteAandacht=()=>muteAandacht;
export const leesSamMuteAandachtSleutels=()=>muteAandachtSleutels;
export function abonneerSamMute(fn:()=>void){muteListeners.add(fn);return()=>muteListeners.delete(fn);}
function meldMute(){muteListeners.forEach(fn=>fn());}
function leesOpgeslagenMute(account:string){try{return localStorage.getItem(muteKey(account))==="true";}catch{return false;}}
function syncMute(account:string,next:boolean){
  const versie=++muteVersion;
  muteKnown=false;updatePauze();
  muteSerial=muteSerial.catch(()=>{}).then(async()=>{
    if(owner!==account||versie!==muteVersion)return;
    try{
      const r=await fetch("/native/sam/mute",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",body:JSON.stringify({muted:next}),signal:AbortSignal.timeout(3500)});
      if(!r.ok||((await r.json()).muted!==next))throw Error("Mute niet bevestigd");
      if(owner===account&&versie===muteVersion){muteKnown=true;updatePauze();}
    }catch{
      if(owner===account&&versie===muteVersion){
        // Fail closed on a missed native reply: no unintended spontaneous
        // output until the user can retry unmuting.
        muted=true;muteKnown=false;try{localStorage.setItem(muteKey(account),"true");}catch{}meldMute();updatePauze();
      }
    }
  });
  return muteSerial;
}
export function zetSamMute(next:boolean){
  if(!owner||!isMac())return;
  muted=next;if(!next){retryResearch();lokaalGesprekAandacht(owner);}try{localStorage.setItem(muteKey(owner),String(next));}catch{}
  meldMute();return syncMute(owner,next);
}

let mailActueel:MailAssessment[]|null=null;let bronAccount="",bronMail:MailAssessment[]|null=null;
const idMail=(m:MailAssessment)=>m.sourceMessageId||m.conversationId;
function ochtendActueel(){const cfg=leesPhonicConfig(owner);return !!owner&&hermesActief()&&cfg.enabled&&cfg.delen&&ochtendWacht(owner);}
// Called from the existing snapshot clock: no separate cloud poll. Pending
// day token survives restart, and only successful playback marks it heard.
export function registreerOchtendbriefing(account:string,nu=new Date()){
  if(account!==owner||!hermesActief())return;const cfg=leesPhonicConfig(account);if(!cfg.enabled||!cfg.delen)return;
  const was=ochtendWacht(account,nu);if(registreerOchtend(account,nu)){if(!was){aanbodGedaan=false;aanbodPogingen=0;aanbodVroegst=0;}startOchtendVoorbereiding();verwerk();}else verversMuteAandacht();
}
function lokaalDag(t:number){return new Date(t).toLocaleDateString("sv-SE",{timeZone:"Europe/Amsterdam"});}
export function zetMeldingAccount(account:string){
  if(owner===account)return;
  annuleerOchtendVoorbereiding();
  if(actief){const t=actief;actief=null;t.controller.abort();t.stop?.();const restore=(t as typeof t & {restore?:()=>void}).restore;if(restore)restore();else t.verplicht?.afgerond(false);}
  for(const t of [...wachtrij.splice(0),...bewaard.splice(0)])t.verplicht?.afgerond(false);failedResearch.splice(0);
  pendingSent=null;pendingDesired=null;
  owner=account;zetPhonicDagAccount(account);onderbroken=account?leesOnderbroken(account):null;if(onderbroken?.waiting)bewaarOnderbroken({...onderbroken,waiting:false});onderzoekIds.clear();gemeldeMail.clear();mailActueel=bronAccount===account?bronMail:null;catchup=false;aandacht=null;catchupSpontaan=false;aanbodGedaan=false;goedkeuring=false;aanbodPogingen=0;aanbodVroegst=0;lockKnown=false;locked=true;++lockEpoch;clearTimeout(timer);timer=undefined;
  schermLocked=true;schermKnown=false;muteKnown=false;muted=account?leesOpgeslagenMute(account):false;++muteVersion;meldMute();verversMuteAandacht();
  if(!account||!isMac())return;
  wachtrij.push(...restoredOwed(account));
  void syncMute(account,muted);
  const epoch=lockEpoch;
  void fetch("/native/screen-lock",{cache:"no-store",signal:AbortSignal.timeout(3000)}).then(r=>r.ok?r.json():null).then(v=>{if(owner===account&&epoch===lockEpoch&&typeof v?.locked==="boolean")zetLock(v.locked);}).catch(()=>{});
}
export function zetMeldingMail(account:string,items:MailAssessment[],beschikbaar:boolean){bronAccount=account;bronMail=beschikbaar?items:null;if(owner===account){mailActueel=bronMail;verversMuteAandacht();if(beschikbaar&&!locked)verwerk();}}
function zetLock(next:boolean){++lockEpoch;schermLocked=next;schermKnown=true;if(next)annuleerOchtendVoorbereiding();updatePauze();if(!next)startOchtendVoorbereiding();}
function updatePauze(){
  lockKnown=schermKnown&&muteKnown;
  zetPauze(!lockKnown||schermLocked||muted);
  verversMuteAandacht();
}
function zetPauze(next:boolean){
  if(locked===next)return;
  const was=locked;locked=next;
  if(next){
    catchup=true;aandacht=null;catchupSpontaan=false;aanbodGedaan=false;goedkeuring=false;aanbodPogingen=0;aanbodVroegst=0;wachtrij.unshift(...bewaard.splice(0));clearTimeout(timer);timer=undefined;
    if(actief){const t=actief;actief=null;t.controller.abort();t.stop?.();const restore=(t as typeof t & {restore?:()=>void}).restore;if(restore)restore();else wachtrij.unshift(t);}
  }else if(was){catchup=catchup||wachtrij.length>0;verwerk();}
}
if(typeof window!=="undefined")window.addEventListener("gskin:screen-lock",e=>{const v=(e as CustomEvent).detail;if(typeof v?.locked==="boolean")zetLock(v.locked);});
let dagStatusGezien="";if(typeof window!=="undefined")abonneerPhonicDag(()=>{const dag=leesPhonicDag();if(!dag.owner||dag.owner!==dagStatusGezien){if(!dag.known)dagStatusGezien="";else if(dag.owner===owner.trim().toLowerCase()){dagStatusGezien=dag.owner;if(!phonicDagStil(owner))queueMicrotask(verwerk);}}verversMuteAandacht();});
function later(){if(locked||timer!==undefined)return;timer=window.setTimeout(()=>{timer=undefined;verwerk();},500);}
function relevantMail(m:MailAssessment){return !m.archivedAt&&!m.savedAt&&!m.handledAt&&!m.handledByUser&&!m.paidAt&&!m.userReplied&&m.category!=="newsletter"&&!m.shipment&&!m.purchase&&!m.payment&&m.focusCorrectie!=="hoeft_niet"&&m.tier!=="hoeft_niet"&&["reply_needed","action_needed"].includes(m.classification);}
// The local journal gets delivery metadata only, never the spoken words or
// mail/route content. The native endpoint accepts only fixed role/status values.
function logUitspraak(t:Melding,status:"delivered"|"not_delivered"){
  if(!isMac()||!t.account||t.account!==owner)return;
  const bron=t.onderzoek?.bron;const role=bron==="nieuws-monitor"||bron==="nieuws"?"nieuws":bron==="verkeer-monitor"||bron==="verkeer"||bron==="werkroute"?"route":t.mailIds?.length?"mail":t.verplicht?.regels.some(r=>r.soort.includes("factuur")||r.soort.includes("betaal"))?"betalingen":"sam";
  void fetch("/native/office",{method:"POST",cache:"no-store",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:t.account,action:"notification_status",role,status}),signal:AbortSignal.timeout(5000)}).catch(()=>undefined);
}
const autonomeMelding=(t:Melding)=>!!t.onderzoek&&["nieuws-monitor","verkeer-monitor"].includes(t.onderzoek.bron??"");
const actueelOnderzoek=(t:Melding,nu=Date.now())=>!!t.onderzoek&&nu-t.moment<=Math.max(0,Math.min(60*60*1000,t.onderzoek.maxLeeftijdMs??60*60*1000));
const verkeersMelding=(t:Melding)=>t.onderzoek?.bron==="verkeer"||t.onderzoek?.bron==="verkeer-monitor";
export const kanStopActieveFileMelding=(account:string)=>account===owner&&!locked&&isSamAudioSpelend()&&typeof actief?.stopFile==="function";
// A deliberate click is not a lock/mute failure: cancel this playback and
// discard already queued Filemon parts instead of silently resuming the batch.
export function stopActieveFileMelding(account:string):boolean{
  if(!kanStopActieveFileMelding(account))return false;
  const t=actief!;const stop=t.stopFile!;
  actief=null;t.controller.abort();t.stop?.();stop();
  clearTimeout(timer);timer=undefined;
  for(const rij of [wachtrij,bewaard])for(let i=rij.length-1;i>=0;i--)if(rij[i].onderzoek?.bron==="verkeer-monitor")rij.splice(i,1);
  verversMuteAandacht();return true;
}
// Manual line-game interruption applies to every automatic notification,
// not only Filemon. Detach first so late async completion cannot mark heard,
// advance a multi-part summary, reopen a call or requeue the same playback.
export const kanStopActieveMelding=(account:string)=>account===owner&&!locked&&!!actief&&!leesPhonicState().active&&!leesPhonicState().screenWaiting;
export function stopActieveMelding(account:string):boolean{
  if(stopActieveFileMelding(account))return true;
  if(!kanStopActieveMelding(account))return false;
  const t=actief!;
  actief=null;t.controller.abort();t.stop?.();
  clearTimeout(timer);timer=undefined;
  const restore=(t as typeof t & {restore?:()=>void}).restore;
  if(t.owedId){if(!failedResearch.some(a=>a.owedId===t.owedId))failedResearch.push(t);logUitspraak(t,"not_delivered");}
  else if(t.onderzoek){logUitspraak(t,"not_delivered");}
  else if(restore)restore();
  else if(t.verplicht||t.mailIds?.length)bewaard.unshift(t);
  goedkeuring=false;aanbodGedaan=true;
  verversMuteAandacht();
  return true;
}
/** Remove only pending generic national alerts when this policy is loaded.
 * A pending message is not heard; never invoke its delivery callback or touch
 * explicit research, appointment/commute reminders or an active speech turn. */
export function verwijderLandelijkeFilemeldingen(account:string):number{
  if(!account||account!==owner)return 0;
  let verwijderd=0;
  for(const rij of [wachtrij,bewaard])for(let i=rij.length-1;i>=0;i--)
    if(rij[i].account===account&&rij[i].onderzoek?.bron==="verkeer-monitor"){rij.splice(i,1);verwijderd++;}
  if(verwijderd)verversMuteAandacht();
  return verwijderd;
}
const fileKaartMelding=(t:Melding)=>t.onderzoek?.bron==="verkeer-monitor"&&geldigeFileKaartId(t.onderzoek.kaart_id);
const nieuwsKaartMelding=(t:Melding)=>t.onderzoek?.bron==="nieuws-monitor"&&geldigeNieuwsKaartKop(t.onderzoek.kaart_nieuws_kop,t.onderzoek.tekst);
const kaartMelding=(t:Melding)=>fileKaartMelding(t)||nieuwsKaartMelding(t);
async function toonKaartVoorMelding(t:Melding,signaal:AbortSignal){
  if(fileKaartMelding(t))return toonFileVoorMelding(t,signaal);
  if(locked||t.account!==owner||!nieuwsKaartMelding(t)||!actueelOnderzoek(t)||signaal.aborted)return;
  const r=t.onderzoek!,bron={modus:"nieuws" as const,antwoord:r.tekst,items:[{titel:r.kaart_nieuws_kop}]};
  await bedienKaartMetHermes(t.account,"Toon de letterlijk genoemde, eenduidige openbare hoofdplaats uit deze bevestigde nieuwskop, indien aanwezig.","nieuws",bron,AbortSignal.any([signaal,AbortSignal.timeout(20000)]));
}

async function toonFileVoorMelding(t:Melding,signaal:AbortSignal){
  if(locked||t.account!==owner||!fileKaartMelding(t)||!actueelOnderzoek(t)||signaal.aborted)return;
  const r=t.onderzoek!,id=r.kaart_id!;
  const signal=AbortSignal.any([signaal,AbortSignal.timeout(18000)]);
  const plaatsen=fileBronPlaatsen(r.kaart_plaatsen,r.tekst);
  const bron={modus:"verkeer" as const,antwoord:r.tekst,items:[{kaart_id:id,locaties:plaatsen}]};
  // The viewer is authoritative for the exact current file geometry. If the
  // source only has VILD references rather than explicit XML coordinates,
  // centre on a literally reported and independently geocoded public place.
  // No invented road geometry or claim of an exact position.
  const snapshot=await haalKaartlaag("verkeer",AbortSignal.any([signal,AbortSignal.timeout(5000)])).catch(()=>null);
  const exact=snapshot?.punten.some(p=>p.id===id&&p.fileGemeld===true)?await bedienKaartMetHermes(t.account,"Toon deze bevestigde file op de kaart.","verkeer",bron,AbortSignal.any([signal,AbortSignal.timeout(7000)]),{actie:"file",waarde:id,niveau:"stad",aan:true}):{beschikbaar:false};
  if(exact.beschikbaar||locked||t.account!==owner||signal.aborted||!actueelOnderzoek(t))return;
  for(const plaats of plaatsen){
    if(signal.aborted||locked||t.account!==owner||!actueelOnderzoek(t))return;
    const resultaat=await bedienKaartMetHermes(t.account,"Toon deze bevestigde openbare plaats bij de file.","verkeer",bron,signal,{actie:"plaats",waarde:plaats,niveau:"stad",aan:true});
    if(resultaat.beschikbaar)return;
  }
}

const reisMelding=(t:Melding)=>!!t.verplicht?.regels.length&&t.verplicht.regels.every(r=>r.soort==="reis");
const reisSpraak=(r:SamHerinnering)=>r.naam==="je werk"?r.tekst:r.tekst.replace(r.naam,"je volgende afspraak");
function actueleReisRegels(t:Melding):SamHerinnering[]{
  if(!reisMelding(t)||!t.verplicht?.geldig()||!hermesActief())return [];
  const regels=t.verplicht.refresh?.()??t.verplicht.regels;return regels.every(r=>r.soort==="reis")?regels:[];
}
const zelfdeReisRegels=(a:SamHerinnering[],b:SamHerinnering[])=>a.length>0&&a.length===b.length&&a.every((r,i)=>r.sleutel===b[i].sleutel&&r.tekst===b[i].tekst&&r.fase===b[i].fase&&r.fileKaartId===b[i].fileKaartId&&r.fileVertraging===b[i].fileVertraging);
async function toonReisFile(account:string,regels:SamHerinnering[],signal:AbortSignal){
  for(const r of regels){if(signal.aborted||locked||account!==owner)return false;if(!r.fileVertraging||!geldigeFileKaartId(r.fileKaartId))continue;
    // The existing exact-file action itself reads the current native cached
    // feed and refuses absent IDs; no duplicate source fetch or model call.
    const id=r.fileKaartId,bron={modus:"verkeer" as const,antwoord:reisSpraak(r),items:[{kaart_id:id}]};
    const resultaat=await bedienKaartMetHermes(account,"Toon deze bevestigde file op de berekende route.","verkeer",bron,AbortSignal.any([signal,AbortSignal.timeout(12000)]),{actie:"file",waarde:id,niveau:"stad",aan:true});
    if(!resultaat.beschikbaar&&resultaat.reden?.includes("Geen bevestigde exacte locatie"))return false;
  }
  return !signal.aborted;
}
export function samGemisteFeiten(taken:Melding[],items:MailAssessment[]|null,account:string,nu=Date.now(),agendaToevoegen=true){
  const geldig=taken.filter(t=>t.account===account&&nu-t.moment<24*3600000&&(!!t.mailIds?.length||!!t.verplicht||autonomeMelding(t)&&actueelOnderzoek(t,nu)||!t.onderzoek&&lokaalDag(t.moment)===lokaalDag(nu))&&(!t.verplicht||(hermesActief()&&t.verplicht.geldig())));
  const ids=new Set(geldig.flatMap(t=>t.mailIds??[]));const mail=(items??[]).filter(m=>ids.has(idMail(m))&&relevantMail(m));
  const regels=[...new Map(geldig.flatMap(t=>t.verplicht?.refresh?.()??t.verplicht?.regels??[]).map(r=>[r.sleutel,r])).values()];
  const feiten=samMailFeiten(mail).berichten.map(m=>`${m.afzender||"Een afzender"} heeft een bericht${m.onderwerp?` over ${m.onderwerp}`:""}${m.actie?`: ${m.actie}`:""}.`);
  const herinneringen=regels.map(r=>r.soort==="reis"?reisSpraak(r):r.tekst);
  // Eén compacte beurt, geen verzonnen briefjes of routeberekeningen. De overige bronpunten blijven in het dashboard.
  const specialistTaken=geldig.filter(t=>autonomeMelding(t)&&actueelOnderzoek(t,nu));
  const specialistFeiten=specialistTaken.map(t=>t.onderzoek!.tekst);
  const delen=[...herinneringen,...feiten,...specialistFeiten];
  if(agendaToevoegen&&delen.length&&!regels.some(r=>r.soort==="reis")){
    const agenda=leesHermesMomentopname(account);if(agenda?.dag===lokaalDag(nu)&&agenda.agendaBeschikbaar===true){
      const komende=agenda.agenda.map(v=>v as {titel?:string;datum?:string;start?:string;heleDag?:boolean}).filter(v=>v.datum===agenda.dag&&!v.heleDag&&v.start&&Date.parse(v.start)>nu&&Date.parse(v.start)-nu<=2*3600000).sort((a,b)=>Date.parse(a.start!)-Date.parse(b.start!))[0];
      if(komende?.start){const tijdDelen=new Intl.DateTimeFormat("en-GB",{hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZone:"Europe/Amsterdam"}).formatToParts(new Date(komende.start));const tijd=spreekVandaag(Number(tijdDelen.find(x=>x.type==="hour")?.value),Number(tijdDelen.find(x=>x.type==="minute")?.value));const titel=komende.titel?.trim();const veiligeTitel=titel&&titel.length<=80&&!/[0-9@]|https?:|straat|laan|weg|adres|postcode/iu.test(titel)?titel:"";delen.push(`Je hebt om ${tijd} ${veiligeTitel?`de afspraak ${veiligeTitel}`:"een afspraak"}.`);}
    }
  }
  const gekozen:string[]=[];for(const deel of delen){if(gekozen.join(" ").length+deel.length>950||gekozen.length>=8)break;gekozen.push(deel);}const over=delen.length-gekozen.length;const tekst=delen.length?`Terwijl ik je niet mocht onderbreken, ${feiten.length?"heb ik je nieuwe e-mail uitgesorteerd. Dit vraagt nog aandacht.":"zijn er dingen bijgekomen die nu nog aandacht verdienen."} ${gekozen.join(" ")}${over?` Er staan nog ${over} andere aandachtspunten in Focus.`:""}`:"";
  return {geldig,tekst:tekst.slice(0,1180),aandachtSleutels:[...mail.map(m=>"mail:"+idMail(m)),...regels.map(r=>"herinnering:"+r.sleutel),...specialistTaken.map(t=>"onderzoek:"+(t.owedId??t.onderzoek!.id))]};
}
// Alleen een lokaal, werkelijk wachtend relevant bericht laat het mute-icoon
// knipperen. Geen bronverzoeken, spraak, achtergrondtaak of wijziging aan de queue.
// Independent of the native mute bit: the remote browser has its own mute.
// Publish only an authenticated, deduplicated queue boolean, never the facts.
let pendingDesired:{account:string;pending:boolean}|null=null,pendingSent:{account:string;pending:boolean}|null=null,pendingRunning=false;
function publiceerWebPending(account:string,pending:boolean){
  if(!account||!isMac())return;pendingDesired={account,pending};
  if(pendingRunning||pendingSent?.account===account&&pendingSent.pending===pending)return;
  pendingRunning=true;const actuele=pendingDesired;
  void fetch('/native/sam/pending',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(actuele),signal:AbortSignal.timeout(3500)})
    .then(async r=>{if(r.ok&&(await r.json()).pending===actuele.pending)pendingSent=actuele;})
    .catch(()=>{}).finally(()=>{pendingRunning=false;if(pendingDesired&&pendingDesired!==actuele&&(pendingDesired.account!==actuele.account||pendingDesired.pending!==actuele.pending))publiceerWebPending(pendingDesired.account,pendingDesired.pending);});
}
function verversMuteAandacht(){
  clearTimeout(muteAandachtTimer);muteAandachtTimer=undefined;
  let volgende=false;
  let sleutels:string[]=[];
  if(owner){
    const nu=Date.now(),taken=[...wachtrij,...bewaard,...failedResearch];
    if(onderbroken&&!geldigOnderbroken(onderbroken))bewaarOnderbroken(null);
    try{
      const onderbrokenWacht=leesOnderbrokenGesprek()&&onderbroken?.offered!==true,ochtend=ochtendActueel();
      volgende=onderbrokenWacht||ochtend;
      sleutels=[...(onderbrokenWacht&&onderbroken?["onderbroken:"+onderbroken.moment]:[]),...(ochtend?["ochtend:"+lokaalDag(nu)]:[])];
      const gemist=samGemisteFeiten(taken,mailActueel,owner,nu);
      const onderzoek=taken.filter(t=>t.account===owner&&!!t.onderzoek&&!autonomeMelding(t)&&(!!t.owedId||(actueelOnderzoek(t,nu)||!!t.onderzoek.verlopenTekst)&&nu-t.moment<86400000));
      volgende=volgende||!!gemist.tekst||onderzoek.length>0;
      const geproduceerd=taken.filter(t=>t.account===owner&&!!t.voorbereideAandachtTekst&&nu-t.moment<86400000);volgende=volgende||geproduceerd.length>0;sleutels.push(...geproduceerd.map(sleutelMelding));
      // Stable, owner-local notification identities; no text or new queue action.
      sleutels.push(...(gemist.tekst?gemist.aandachtSleutels:[]),...onderzoek.map(t=>"onderzoek:"+(t.owedId??t.onderzoek!.id)));
    }catch{/* Geen onbevestigde aandachtstatus. */}
    if(volgende&&typeof window!=="undefined")muteAandachtTimer=window.setTimeout(verversMuteAandacht,15000);
  }
  publiceerWebPending(owner,volgende);
  const nietBeantwoord=(!isSamSpraakBezig())&&(aandacht?.fase==="wacht"&&aandacht.keys.some(k=>aandachtSleutels().includes(k))||aanbodGedaan&&!goedkeuring&&(ochtendActueel()||!!beoordeelBewaard(false).tekst));
  const nativeAandacht=wachtendSpraaksignaal(volgende,{muted,lockKnown:schermKnown,locked:schermLocked,budgetPaused:phonicDagPauze(owner),attentionWaiting:nietBeantwoord});
  const uniek=[...new Set(sleutels)].sort(),gewijzigd=uniek.length!==muteAandachtSleutels.length||uniek.some((v,i)=>v!==muteAandachtSleutels[i]);
  if(gewijzigd)muteAandachtSleutels=uniek;
  if(nativeAandacht!==muteAandacht||gewijzigd){muteAandacht=nativeAandacht;meldMute();}
}
// A question is not delivery. Keep all original facts locally until the owner
// explicitly agrees; a decline, silence, failed call or re-lock never consumes them.
function beoordeelBewaard(agendaToevoegen=true){
  const nu=Date.now();
  for(let i=bewaard.length-1;i>=0;i--){const t=bewaard[i];if(t.account!==owner||nu-t.moment>=86400000||(autonomeMelding(t)&&!actueelOnderzoek(t,nu))||t.verplicht&&!t.verplicht.geldig()){bewaard.splice(i,1);t.verplicht?.afgerond(false);}}
  const bekend=bewaard.filter(t=>!(mailActueel===null&&t.mailIds?.length));
  return samGemisteFeiten(bekend,mailActueel,owner,nu,agendaToevoegen);
}
const sleutelMelding=(t:Melding)=>t.owedId?"owed:"+t.owedId:t.onderzoek?"research:"+t.onderzoek.id:t.mailIds?.length?"mail:"+[...t.mailIds].sort().join(":"):t.verplicht?"reminder:"+t.moment+":"+t.verplicht.regels.map(r=>r.sleutel).sort().join(":"):"event:"+t.moment+":"+t.context.gebeurtenis;
const onderbrokenAandacht=()=>onderbroken&&!onderbroken.offered&&!onderbroken.remote&&!onderbroken.waiting?"interrupted:"+onderbroken.moment:null;
function aandachtSleutels(){return [...wachtrij,...bewaard,...failedResearch].filter(t=>t.account===owner).map(sleutelMelding).concat(onderbrokenAandacht()?[onderbrokenAandacht()!]:[]);}
function magDezeMelding(key:string){return goedkeuring||aandachtToegestaan(aandacht,owner,lockEpoch,key);}
function vraagSpontaneAandacht(key:string){
  if(magDezeMelding(key))return true;
  aandacht=behoudActueleAandacht(aandacht,owner,lockEpoch,aandachtSleutels());
  if(aandacht||locked||!lockKnown||phonicDagStil(owner))return false;
  if(isSamSpraakBezig()){later();return false;}
  const account=owner,cfg=leesPhonicConfig(account);if(!account||!cfg.enabled||!cfg.delen)return false;
  const epoch=lockEpoch;
  aandacht=beginAandacht(account,epoch,[key,...aandachtSleutels()]);
  zetPhonicState({state:"connecting",active:true,armed:cfg.wake});
  // Start only the proven native attention offer, never pending message facts.
  // This offer is attempted once per actual pending batch, not a retry loop.
  void phonicPost("start",{account,voice:cfg.voice,karakter:leesSamKarakter(),delen:cfg.delen,memory:false,limit_minutes:cfg.limitMinutes,reset_day:cfg.resetDay,melding_vraag:true,ochtend_vraag:false,ochtend_met_meldingen:false,tijd:new Date().toLocaleString("nl-NL",{timeZone:"Europe/Amsterdam"})}).catch(()=>{
    if(owner!==account||lockEpoch!==epoch)return;
    aandacht=eindeAandacht(aandacht,account,epoch);
    if(leesPhonicState().state==="connecting")zetPhonicState({state:"idle",active:false,armed:cfg.wake});
    verversMuteAandacht();
  });
  return false;
}
function vraagBewaardeMeldingen(){
  if(locked||actief||aanbodGedaan||goedkeuring||(!ochtendActueel()&&!beoordeelBewaard().tekst))return;
  if(Date.now()<aanbodVroegst)return;
  if(isSamSpraakBezig()){later();return;}
  if(ochtendActueel()){const taak=startOchtendVoorbereiding(true);if(taak&&!taak.plan)return;}
  const account=owner,cfg=leesPhonicConfig(account);if(!cfg.enabled||!cfg.delen){aanbodGedaan=true;return;}
  aanbodGedaan=true;aanbodPogingen++;const epoch=lockEpoch;
  zetPhonicState({state:"connecting",active:true,armed:cfg.wake});
  void phonicPost("start",{account,voice:cfg.voice,karakter:leesSamKarakter(),delen:cfg.delen,memory:cfg.memory,limit_minutes:cfg.limitMinutes,reset_day:cfg.resetDay,melding_vraag:true,ochtend_vraag:ochtendActueel(),ochtend_met_meldingen:!!beoordeelBewaard(false).tekst,tijd:new Date().toLocaleString("nl-NL",{timeZone:"Europe/Amsterdam"})}).catch(()=>{
    if(owner===account&&leesPhonicState().state==="connecting")zetPhonicState({state:"idle",active:false,armed:cfg.wake});
    herstelAanbod(account,epoch);verwerk();
  });
}
export function leesBewaardeMeldingen(account:string,automatisch=false){
  if(account!==owner||locked||!lockKnown)return;
  aandacht=null;retryResearch();goedkeuring=true;catchupSpontaan=automatisch;catchup=true;aanbodGedaan=true;verwerk();
}
if(typeof window!=="undefined")window.addEventListener("gskin:phonic",e=>{
  const v=(e as CustomEvent).detail;
  if(v?.type==="melding_toestemming"&&v.account===owner&&!locked&&lockKnown){
    if(aandacht?.fase==="aanbod"&&v.automatisch===true){aandacht=bevestigAandacht(aandacht,owner,lockEpoch);if(catchup){goedkeuring=true;catchupSpontaan=true;aanbodGedaan=true;}verwerk();}
    else leesBewaardeMeldingen(v.account,v.automatisch===true);
  }
  else if(v?.type==="melding_vraag_niet_gesteld"&&v.account===owner){
    if(aandacht?.fase==="aanbod"){aandacht=eindeAandacht(aandacht,owner,lockEpoch);verversMuteAandacht();}
    else if(aanbodGedaan)herstelAanbod(owner,lockEpoch);
  }
  else if(v?.type==="call_interrupted_pending"&&typeof v.account==="string"&&owner&&v.account.trim().toLowerCase()===owner.trim().toLowerCase()&&isMac()){
    bewaarOnderbroken({moment:Date.now(),task:v.task===true,remote:v.remote===true,waiting:v.waiting===true,offered:false});verwerk();
  }else if(v?.type==="call_callback_missed"&&typeof v.account==="string"&&owner&&v.account.trim().toLowerCase()===owner.trim().toLowerCase()&&onderbroken){bewaarOnderbroken({...onderbroken,waiting:false});showSamHerinneringNotification("De verbinding viel weg. Open de lijn opnieuw om verder te praten.");later();verversMuteAandacht();}
  else if(v?.type==="call_callback_resumed"&&typeof v.account==="string")sluitOnderbrokenGesprek(v.account);
  else if(v?.type==="ended"||v?.type==="state"&&v.active===false){if(!v.remote)aandacht=eindeAandacht(aandacht,owner,lockEpoch);later();queueMicrotask(verversMuteAandacht);}
  else if(v?.type==="state"&&v.active===true)queueMicrotask(verversMuteAandacht);
});
function vatSamen(){
  if(locked||actief||!wachtrij.length)return;
  // Explicit research results keep their own return channel (processed first).
  bewaard.push(...wachtrij.splice(0));catchup=false;
  while(bewaard.length>100)bewaard.shift()!.verplicht?.afgerond(false);
}
function leesSamenvatting(){
  if(locked||actief||!goedkeuring)return;
  if(isSamSpraakBezig()){later();return;}
  const spontaan=catchupSpontaan;catchupSpontaan=false;goedkeuring=false;
  const ochtend=ochtendActueel(),dag=ochtendDatum(),account=owner;
  const {geldig}=beoordeelBewaard(!ochtend);
  const kaartDelen=geldig.filter(kaartMelding),reisDelen=geldig.filter(reisMelding);
  const {tekst}=samGemisteFeiten(geldig.filter(t=>!kaartMelding(t)&&!reisMelding(t)),mailActueel,account,Date.now(),!ochtend);
  const batch=bewaard.filter(t=>!(mailActueel===null&&t.mailIds?.length));
  for(const t of batch)bewaard.splice(bewaard.indexOf(t),1);
  for(const t of batch)if(!geldig.includes(t))t.verplicht?.afgerond(false);
  const t:ActieveMelding={account,moment:Date.now(),context:{gebeurtenis:"vraag naar actuele aandacht",feiten:{}} as SamContext,controller:new AbortController()};
  actief=t;let gelezen=false;const gelezenKaarten=new Set<Melding>();
  const restore=()=>{if(!gelezen)bewaard.unshift(...geldig.filter(a=>!gelezenKaarten.has(a)));goedkeuring=false;};
  (t as typeof t & {restore?:()=>void}).restore=restore;
  const klaar=()=>{if(actief!==t)return;actief=null;verwerk();};
  const meldGelezen=()=>{gelezen=true;for(const a of geldig){if(gelezenKaarten.has(a))continue;a.verplicht?.afgerond(true);logUitspraak(a,"delivered");}};
  const speel=(boodschap:string,afgerond:()=>void,deel?:OchtendDeel,file?:Melding,fileSamenvatting=false,route?:{melding:Melding;regels:SamHerinnering[];vervolg:()=>void})=>{if(actief!==t||locked||t.controller.signal.aborted)return;t.stopFile=undefined;t.stop=speelSam(boodschap,account,status=>{if(actief!==t)return;if(status==="spreekt"){
    if(file||fileSamenvatting||route?.regels.some(r=>r.fileVertraging))t.stopFile=()=>{for(const a of geldig){if(gelezenKaarten.has(a))continue;if(a===route?.melding){a.verplicht?.afgerond(false,true);logUitspraak(a,"not_delivered");}else if(!verkeersMelding(a))bewaard.unshift(a);else if(a===file||fileSamenvatting)logUitspraak(a,"not_delivered");}goedkeuring=false;aanbodGedaan=true;};
    return;
  }t.stopFile=undefined;if(status==="klaar")afgerond();else{if(ochtend)logUitspraak(t,"not_delivered");restore();klaar();}},{exact:true,automatisch:true,budgetExpliciet:true,aandachtBevestigd:spontaan,onderzoek:ochtend,voorAfspelen:route?async signal=>{
    const geldig=()=>actief===t&&!locked&&!signal.aborted&&zelfdeReisRegels(route.regels,actueleReisRegels(route.melding));
    const annuleer=()=>{if(actief!==t)return;t.stop?.();gelezenKaarten.add(route.melding);route.melding.verplicht?.afgerond(false);logUitspraak(route.melding,"not_delivered");route.vervolg();};
    if(!geldig()){annuleer();return;}
    if(!await toonReisFile(account,route.regels,AbortSignal.any([signal,t.controller.signal]))||!geldig()){annuleer();return;}
  }:file?async signal=>{if(locked||actief!==t)return;await toonKaartVoorMelding(file,AbortSignal.any([signal,t.controller.signal]));}:deel?.kaart&&deel.bron?async(signal)=>{if(locked||actief!==t)return;const limiet=AbortSignal.any([signal,t.controller.signal,AbortSignal.timeout(15000)]);await bedienKaartMetHermes(account,"Toon de bevestigde openbare plaats uit dit nieuwsbericht.","nieuws",deel.bron,limiet,deel.kaart);}:undefined});};
  const spreekKaartDelen=(i=0)=>{
    if(actief!==t||locked||t.controller.signal.aborted)return;
    if(i>=kaartDelen.length){meldGelezen();klaar();return;}
    const file=kaartDelen[i];
    if(!actueelOnderzoek(file)){gelezenKaarten.add(file);spreekKaartDelen(i+1);return;}
    speel(file.onderzoek!.tekst,()=>{gelezenKaarten.add(file);logUitspraak(file,"delivered");spreekKaartDelen(i+1);},undefined,file);
  };
  const spreekReisDelen=(i=0)=>{
    if(actief!==t||locked||t.controller.signal.aborted)return;
    if(i>=reisDelen.length){spreekKaartDelen();return;}
    const a=reisDelen[i],regels=actueleReisRegels(a),vervolg=()=>spreekReisDelen(i+1);
    if(!regels.length){gelezenKaarten.add(a);a.verplicht?.afgerond(false);vervolg();return;}
    speel(regels.map(reisSpraak).join(" "),()=>{gelezenKaarten.add(a);a.verplicht?.afgerond(true);logUitspraak(a,"delivered");vervolg();},undefined,undefined,false,{melding:a,regels,vervolg});
  };
  const naSamenvatting=()=>{
    for(const a of geldig){if(kaartMelding(a)||reisMelding(a)||gelezenKaarten.has(a))continue;gelezenKaarten.add(a);a.verplicht?.afgerond(true);logUitspraak(a,"delivered");}
    spreekReisDelen();
  };
  if(!ochtend){
    if(tekst)speel(tekst,naSamenvatting,undefined,undefined,geldig.some(a=>verkeersMelding(a)&&!fileKaartMelding(a)));
    else if(kaartDelen.length||reisDelen.length)spreekReisDelen();
    else speel(bewaard.length?"Ik kan de bewaarde mailmeldingen nog niet controleren.":"Er zijn geen relevante bewaarde meldingen meer.",()=>{meldGelezen();klaar();});
    return;
  }
  // Prepare current commute and cached facts only AFTER explicit yes. Preserve
  // the morning token on any lock, account change, failure or interruption.
  const voorbereiding=startOchtendVoorbereiding(true);
  void (voorbereiding?.belofte??bereidOchtendbriefing(account,t.controller.signal)).then(plan=>{
    if(actief!==t||locked||t.controller.signal.aborted)return;if(!plan.tekst.trim()){restore();klaar();return;}
    const delen=bundelOchtendDelen(plan);const laatste=delen.at(-1);let rest=tekst,verkeerInLaatste=false;
    const verkeerInRest=geldig.some(a=>verkeersMelding(a)&&!fileKaartMelding(a));
    if(laatste&&!laatste.kaart&&rest&&laatste.tekst.length+rest.length+1<=850){laatste.tekst+=" "+rest;rest="";verkeerInLaatste=verkeerInRest;}
    const rondOchtendAf=()=>{ochtendGehoord(account,dag);annuleerOchtendVoorbereiding();logUitspraak(t,"delivered");if(rest)speel(rest,naSamenvatting,undefined,undefined,verkeerInRest);else naSamenvatting();};
    const volgende=(i:number)=>{if(actief!==t||locked||t.controller.signal.aborted)return;if(i>=delen.length){rondOchtendAf();return;}const deel=delen[i];speel(deel.tekst,()=>volgende(i+1),deel,undefined,verkeerInLaatste&&deel===laatste);};volgende(0);
  }).catch(()=>{if(actief===t){restore();klaar();}});
}

function ruimWachtendeOp(){const nu=Date.now();for(let i=wachtrij.length-1;i>=0;i--){const t=wachtrij[i];if(t.account!==owner||!t.owedId&&nu-t.moment>=86400000||(!t.onderzoek&&!t.mailIds?.length&&!t.verplicht&&lokaalDag(t.moment)!==lokaalDag(nu))||t.verplicht&&!t.verplicht.geldig()){wachtrij.splice(i,1);t.verplicht?.afgerond(false);}}while(wachtrij.length>=100){const i=wachtrij.findIndex(t=>!t.owedId);if(i<0)break;wachtrij.splice(i,1)[0].verplicht?.afgerond(false);}}
function isMac() { return typeof document !== "undefined" && document.documentElement.hasAttribute("data-gskin-desktop"); }
// Speak a single exact invitation, without pretending to know the unfinished
// task after the normal context lifetime. This is not a second live callback.
function biedOnderbrokenAan():boolean{
  const p=onderbroken;if(!p||!geldigOnderbroken(p)||p.remote||p.waiting||p.offered||!leesPhonicConfig(owner).enabled)return false;
  if(!vraagSpontaneAandacht("interrupted:"+p.moment))return true;
  if(isSamSpraakBezig()){later();return true;}
  bewaarOnderbroken({...p,offered:true});const account=owner;
  const tekst=Date.now()-p.moment>60*60*1000?"Daan, ons gesprek werd eerder onderbroken. Ik heb de details niet meer paraat. Zullen we opnieuw verder praten?":p.task?"Daan, je had nog een opdracht. Zullen we verder praten?":"Daan, ons gesprek werd onderbroken. Zullen we verder praten?";
  const t:ActieveMelding={account,moment:p.moment,context:{gebeurtenis:"vraag naar actuele aandacht",feiten:{}},controller:new AbortController()};actief=t;(t as typeof t & {restore?:()=>void}).restore=()=>{};
  t.stop=speelSam(tekst,account,status=>{if(actief!==t||status==="spreekt")return;actief=null;verwerk();},{exact:true,automatisch:true,budgetExpliciet:true,aandachtBevestigd:true});return true;
}
function verwerk() {
  verversMuteAandacht();
  if (locked||!lockKnown||actief||onderbroken?.waiting) return;
  aandacht=behoudActueleAandacht(aandacht,owner,lockEpoch,aandachtSleutels());
  const dagStil=phonicDagStil(owner);if(dagStil&&!goedkeuring&&aandacht?.fase!=="bevestigd")return;
  // Explicitly requested results must not be folded into routine catch-up.
  const onderzoekIndex=wachtrij.findIndex(t=>!!t.onderzoek&&(!catchup||!autonomeMelding(t))&&(!dagStil||!autonomeMelding(t)||magDezeMelding(sleutelMelding(t))));
  if(onderzoekIndex>=0){
    const sleutel=sleutelMelding(wachtrij[onderzoekIndex]);if(!vraagSpontaneAandacht(sleutel))return;
    const spontaan=aandachtToegestaan(aandacht,owner,lockEpoch,sleutel);
    if(isSamSpraakBezig()){later();return;}
    const taak:ActieveMelding={...wachtrij.splice(onderzoekIndex,1)[0],controller:new AbortController()};
    const resultaat=taak.onderzoek!;
    const verlopen=Date.now()-taak.moment>Math.min(60*60*1000,resultaat.maxLeeftijdMs??60*60*1000);
    if(taak.account!==owner||verlopen&&!resultaat.verlopenTekst&&!taak.owedId){verwerk();return;}
    actief=taak;let hoorbaar=false;let afgemaakt=false;let spraaktekst=verlopen?(resultaat.verlopenTekst??"Ik was je nog een terugkoppeling verschuldigd. Het onderzoeksresultaat is inmiddels verouderd; ik kan het opnieuw voor je ophalen."):resultaat.tekst;
    (taak as typeof taak & {restore?:()=>void}).restore=()=>{if(taak.owedId?!afgemaakt:!hoorbaar)wachtrij.unshift(taak);};
    const klaar=()=>{if(actief===taak){actief=null;verwerk();}};
    const start=()=>{
      if(actief!==taak||locked||taak.controller.signal.aborted)return;
      if(phonicDagStil(owner)&&!goedkeuring&&!spontaan){actief=null;wachtrij.unshift(taak);verversMuteAandacht();return;}
      if(isSamSpraakBezig()){window.setTimeout(start,250);return;}
      taak.stop=speelSam(spraaktekst,taak.account,(status,uitleg)=>{
        if(actief!==taak)return;
        if(status==="spreekt"){hoorbaar=true;if(verkeersMelding(taak))taak.stopFile=()=>logUitspraak(taak,"not_delivered");return;}
        taak.stopFile=undefined;
        if(status==="klaar"){afgemaakt=true;forgetOwed(taak);logUitspraak(taak,"delivered");if(!verlopen&&resultaat.assignmentId)void fetch("/native/phonic/assignment-feedback",{method:"POST",cache:"no-store",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:taak.account,id:resultaat.assignmentId,delivered:true,productOffer:resultaat.assignmentProductChoice}),signal:AbortSignal.timeout(5000)}).catch(()=>{});void Promise.resolve().then(()=>!verlopen?resultaat.na?.(taak.controller.signal):undefined).catch(()=>{}).then(klaar);return;}
        if(!hoorbaar&&!goedkeuring&&(phonicDagPauze(owner)||uitleg==="Meldingen blijven bewaard; dagrichtwaarde bereikt.")){wachtrij.unshift(taak);actief=null;verversMuteAandacht();verversPhonicDag();return;}
        // The native endpoint reports this exact busy condition before opening
        // a paid synthesis call. Retry an unheard result once, once the active
        // conversation has ended; never replay partial audible output.
        if(status==="fout"&&!hoorbaar&&!taak.busyRetry&&uitleg==="Sam is nog bezig."){
          taak.busyRetry=true;wachtrij.unshift(taak);actief=null;later();return;
        }
        // A lock race may cancel audio while it is being prepared. Keep an
        // unheard result until unlock; never replay something already spoken.
        void fetch("/native/screen-lock",{cache:"no-store",signal:AbortSignal.timeout(2000)}).then(r=>r.ok?r.json():null).then(v=>{
          if(actief!==taak)return;
          if(v?.locked===true){zetLock(true);return;}

          if(taak.owedId){failedResearch.push(taak);showSamHerinneringNotification("De terugkoppeling van Sam staat nog klaar. Je kunt later opnieuw vragen om die uit te spreken.");logUitspraak(taak,"not_delivered");}else if(!hoorbaar){showSamHerinneringNotification("Sam heeft het onderzoek afgerond, maar kon het resultaat niet uitspreken.");logUitspraak(taak,"not_delivered");}
          klaar();
        }).catch(()=>{if(actief!==taak)return;if(taak.owedId){failedResearch.push(taak);logUitspraak(taak,"not_delivered");}klaar();});
      },{exact:true,automatisch:true,budgetExpliciet:goedkeuring||spontaan,aandachtBevestigd:spontaan||catchupSpontaan,onderzoek:true,voorAfspelen:!verlopen&&kaartMelding(taak)?async signal=>{if(locked||actief!==taak)return;await toonKaartVoorMelding(taak,AbortSignal.any([signal,taak.controller.signal]));}:undefined});
    };
    void Promise.resolve().then(()=>!verlopen?resultaat.voorbereid?.(taak.controller.signal):undefined).then(tekst=>{if(typeof tekst==="string"&&tekst.trim())spraaktekst=tekst;}).catch(()=>{}).then(start);
    return;
  }
  if(dagStil&&goedkeuring){if(wachtrij.length)vatSamen();leesSamenvatting();return;}
  if(biedOnderbrokenAan())return;
  if(catchup){if(wachtrij.length)vatSamen();else catchup=false;}
  if(goedkeuring){leesSamenvatting();return;}
  if(!aanbodGedaan&&(ochtendActueel()||beoordeelBewaard().tekst)){vraagBewaardeMeldingen();return;}
  if(!wachtrij.length)return;
  if(wachtrij[0].voorbereideAandachtTekst&&!vraagSpontaneAandacht(sleutelMelding(wachtrij[0])))return;
  if (isSamSpraakBezig()) {
    if (timer === undefined) timer = window.setTimeout(() => { timer = undefined; verwerk(); }, 250);
    return;
  }
  const taak:ActieveMelding = { ...wachtrij.shift()!, controller: new AbortController() };
  if(taak.account!==owner){taak.verplicht?.afgerond(false);verwerk();return;}
  actief = taak;
  let gemeld=false;
  const klaar = (geslaagd=false) => { if (actief === taak) { actief = null; taak.verplicht?.afgerond(geslaagd||gemeld); verwerk(); } };
  const verplicht=taak.verplicht;
  if(verplicht?.refresh)verplicht.regels=verplicht.refresh();
  if(verplicht && (!verplicht.regels.length||!hermesActief() || !verplicht.geldig())) { klaar(); return; }
  const terugval=verplicht?.regels.map(r=>r.tekst).join(" ");
  const valideer=(tekst:string) => verplicht?.regels.every(r=>tekst.toLowerCase().includes(r.naam.toLowerCase()) &&
    (r.soort!=="afval"||/aan de weg|buiten zetten|buiten te zetten/i.test(tekst)) &&
    (r.status!=="unknown"||/controleer|al betaald|check|nakijken/i.test(tekst)));
  // Reistijd/vertrektijd zijn meetwaarden: speel het exacte advies af en laat
  // een model niet opnieuw rekenen, vertraging verzinnen of privédata opslaan.
  const reis=verplicht?.regels.every(r=>r.soort==="reis")===true;
  if(verplicht && terugval&&!reis) gemeld=showSamHerinneringNotification(terugval);
  void (taak.voorbereideAandachtTekst?Promise.resolve(taak.voorbereideAandachtTekst):reis?Promise.resolve(terugval??null):formuleerSamReactie(taak.context, taak.controller.signal)).then(antwoord => {
    if (locked||actief !== taak || taak.controller.signal.aborted) return;
    const tekst=verplicht && (!antwoord || !valideer(antwoord) || verplicht.regels.some(r=>r.soort==="factuur"&&r.status==="unknown")) ? terugval : antwoord;
    if (!tekst) { if (tekst === null && taak.context.gebeurtenis === "nieuwe mail") speelNotificatieGeluid(); klaar(); return; }
    const sleutel=sleutelMelding(taak);
    if(!magDezeMelding(sleutel)){
      taak.voorbereideAandachtTekst=tekst;actief=null;wachtrij.unshift(taak);
      vraagSpontaneAandacht(sleutel);verversMuteAandacht();return;
    }
    const spontaan=aandachtToegestaan(aandacht,owner,lockEpoch,sleutel);
    const start = () => {
      if (locked||actief !== taak || taak.controller.signal.aborted) return;
      if(phonicDagStil(owner)&&!spontaan&&!goedkeuring){actief=null;wachtrij.unshift(taak);verversMuteAandacht();return;}
      if(verplicht && (!verplicht.regels.length||!hermesActief() || !verplicht.geldig())) { klaar(); return; }
      if (isSamSpraakBezig()) { window.setTimeout(start, 250); return; }
      // Do not transmit appointment names, addresses or current location to
      // Phonic. The local visual travel notification retains the full detail.
      const reisRegels=reis?actueleReisRegels(taak):[];if(reis&&!reisRegels.length){klaar();return;}
      const spraakFeiten=reis?reisRegels.map(reisSpraak).join(" "):tekst;
      const actueel=()=>actief===taak&&!locked&&zelfdeReisRegels(reisRegels,actueleReisRegels(taak));
      taak.stop = speelSam(spraakFeiten, leesSamAccount(), (status,uitleg,audio) => {
        if (status === "spreekt") {if(!reis&&audio?.uitgesproken)onthoudSamReactie(audio.uitgesproken, taak.context);if(reisRegels.some(r=>r.fileVertraging))taak.stopFile=()=>{taak.verplicht?.afgerond(false,true);logUitspraak(taak,"not_delivered");};}
        else if(status==="klaar"){logUitspraak(taak,"delivered");klaar(true);}
        else if(actief===taak){
          if(phonicDagPauze(owner)||uitleg==="Meldingen blijven bewaard; dagrichtwaarde bereikt."){actief=null;wachtrij.unshift(taak);verversMuteAandacht();verversPhonicDag();return;}
          // Native may cancel before the WebView receives its lock event.
          // One local status read on failure closes that race without polling.
          void fetch("/native/screen-lock",{cache:"no-store",signal:AbortSignal.timeout(2000)}).then(r=>r.ok?r.json():null).then(v=>{if(actief!==taak)return;if(v?.locked===true)zetLock(true);else{if(reis&&!gemeld&&actueel())gemeld=showSamHerinneringNotification(reisRegels.map(r=>r.tekst).join(" "));logUitspraak(taak,"not_delivered");klaar();}}).catch(()=>klaar());
        }
      },{exact:reis,automatisch:true,budgetExpliciet:spontaan||goedkeuring,aandachtBevestigd:spontaan,voorAfspelen:reis?async signal=>{
        const annuleer=()=>{if(actief!==taak)return;gemeld=false;taak.controller.abort();taak.stop?.();logUitspraak(taak,"not_delivered");klaar();};
        if(!actueel()||signal.aborted){annuleer();return;}
        if(!await toonReisFile(taak.account,reisRegels,AbortSignal.any([signal,taak.controller.signal]))||!actueel()||signal.aborted){annuleer();return;}
        gemeld=showSamHerinneringNotification(reisRegels.map(r=>r.tekst).join(" "));
      }:undefined});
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
  if(!owner)return;
  const nieuw = items.filter(item => (locked||!focus||!["reply_needed","action_needed","unclassified"].includes(item.classification))&&!gemeldeMail.has(item.sourceMessageId || item.conversationId));
  if (!nieuw.length) return;
  for (const item of nieuw) gemeldeMail.add(item.sourceMessageId || item.conversationId);
  ruimWachtendeOp();wachtrij.push({account:owner,moment:Date.now(),mailIds:nieuw.map(idMail),context:{ gebeurtenis: "nieuwe mail", feiten: samMailFeiten(nieuw) }});
  verwerk();
}
export function speelAllesAfgehandeldMelding(ongelezen: MailAssessment[] = []): void {
  if (!isMac()) return;
  if(!owner||locked)return;
  wachtrij.push({account:owner,moment:Date.now(),context:{ gebeurtenis: "laatste briefje afgehandeld", feiten: { briefjes: 0, ongelezen: samMailFeiten(ongelezen) } }});
  verwerk();
}
export function annuleerAllesAfgehandeldMelding(): void {
  for (let i = wachtrij.length - 1; i >= 0; i--) if (wachtrij[i].context.gebeurtenis === "laatste briefje afgehandeld") wachtrij.splice(i, 1);
  verversMuteAandacht();
  if (actief?.context.gebeurtenis === "laatste briefje afgehandeld") {
    actief.controller.abort(); actief.stop?.(); actief = null; verwerk();
  }
}

export function speelSamHerinneringen(regels:SamHerinnering[],geldig:()=>boolean,afgerond:(geslaagd:boolean,onderbroken?:boolean)=>void,refresh?:()=>SamHerinnering[]) {
  if(!isMac()||!hermesActief()||!regels.length){afgerond(false);return;}
  if(!owner){afgerond(false);return;}
  ruimWachtendeOp();wachtrij.push({account:owner,moment:Date.now(),context:{gebeurtenis:"tijdige herinnering",gevraagd:true,feiten:{herinneringen:regels.map(({sleutel,...r})=>r)}},
    verplicht:{regels,geldig,afgerond,refresh}});
  verwerk();
}

/** Shared return channel for completed research or a specialist's relevant result.
 * The microphone stays closed; the account-bound lock-aware speech queue owns playback. */
export function speelSamOnderzoeksresultaat(account:string,resultaat:Onderzoeksresultaat){
  if(!isMac()||!account||account!==owner||!resultaat.id||!resultaat.tekst.trim()||onderzoekIds.has(resultaat.id))return;
  onderzoekIds.add(resultaat.id);
  if(onderzoekIds.size>256)onderzoekIds.delete(onderzoekIds.values().next().value!);
  ruimWachtendeOp();
  const moment=Date.now();
  const owedId=["nieuws-monitor","verkeer-monitor"].includes(resultaat.bron??"")?undefined:rememberOwed(account,resultaat,moment);
  wachtrij.push({account,moment,owedId,onderzoek:resultaat,context:{gebeurtenis:"vraag naar actuele aandacht",feiten:{}}});
  if(resultaat.maxLeeftijdMs!==undefined){
    const id=resultaat.id;const ttl=Math.max(0,Math.min(60*60*1000,resultaat.maxLeeftijdMs));
    // Capture only the owner and id, not a private geometry closure, so an
    // expired or abandoned route cannot be retained by its own timer.
    window.setTimeout(()=>{
      if(owner!==account)return;
      const t=wachtrij.find(t=>t.account===account&&t.onderzoek?.id===id&&t.moment===moment);
      if(t?.onderzoek){t.onderzoek.voorbereid=undefined;t.onderzoek.na=undefined;if(t.onderzoek.verlopenTekst)t.onderzoek.tekst=t.onderzoek.verlopenTekst;}
      verwerk();
    },ttl);
  }
  verwerk();
}

export function annuleerSamSchermresultaten(account:string){
  if(account!==owner)return;
  for(const rij of [wachtrij,failedResearch])for(let i=rij.length-1;i>=0;i--)if(rij[i].onderzoek?.bron==="scherm"){forgetOwed(rij[i]);rij.splice(i,1);}
  if(actief?.onderzoek?.bron==="scherm"){const t=actief;forgetOwed(t);actief=null;t.controller.abort();t.stop?.();verwerk();}verversMuteAandacht();
}
