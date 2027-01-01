import { STANDAARD_WERKAFSPRAKEN, PERSOONLIJKE_INSTRUCTIES_GEWIJZIGD } from "./persoonlijke-instructies";

/** Mac-only, accountgebonden read-only weergave van de native duurzame wachtrij. */
export const WERKAFSPRAKEN_LOKAAL_GEWIJZIGD="gskin:werkafspraken";
export const WERKAFSPRAKEN_SYNC_GEWIJZIGD="gskin:werkafspraken-sync";
export const MAX_WERKAFSPRAKEN=100_000;
const SERVER="/api/persoonlijke-instructies/automatisch";
const NATIVE="/native/werkafspraken/";
const HERMES_INTERVAL=5*60_000;
const MAX_BATCHES=3;
export type LokaleRegel={ id:string; tekst:string; status:"pending"|"synced" };
export type LokaleWerkafspraken={regels:LokaleRegel[];melding:string;canonical:{werkafspraken:string;bijgewerkt:number}|null;effective_canonical?:string|null};
export type WerkafsprakenSync={ lokaal:LokaleWerkafspraken|null; online:boolean; melding:string };
type SyncOpties={signaal?:AbortSignal;verstuur?:typeof fetch;alleenPending?:boolean;alleenCanoniek?:boolean};
const flights=new Map<string,{taak:Promise<WerkafsprakenSync>;modus:"volledig"|"pending"|"canoniek"}>();
const laatstePoging=new Map<string,number>();
const status=new Map<string,{online:boolean;melding:string}>();
const eigenaar=(account:string)=>account.trim().toLowerCase();
const geldigRegel=(r:unknown):r is LokaleRegel=>!!r&&typeof r==="object"&&"id" in r&&typeof r.id==="string"&&/^[A-Za-z0-9_-]{1,100}$/.test(r.id)&&"tekst" in r&&typeof r.tekst==="string"&&r.tekst.trim().length>0&&r.tekst.length<=500&&!/[\r\n]/.test(r.tekst)&&"status" in r&&(r.status==="pending"||r.status==="synced");
const geldigeTekst=(v:unknown):v is string=>typeof v==="string"&&v.length<=MAX_WERKAFSPRAKEN;
function lokaalAntwoord(v:unknown):LokaleWerkafspraken|null{
  if(!v||typeof v!=="object"||!("regels" in v)||!Array.isArray(v.regels)||!v.regels.every(geldigRegel))return null;
  const canonical="canonical" in v?v.canonical:null;
  if(canonical!==null&&canonical!==undefined&&!(typeof canonical==="object"&&"werkafspraken" in canonical&&geldigeTekst(canonical.werkafspraken)&&"bijgewerkt" in canonical&&typeof canonical.bijgewerkt==="number"&&Number.isFinite(canonical.bijgewerkt)))return null;
  const effective="effective_canonical" in v&&geldigeTekst(v.effective_canonical)?v.effective_canonical:undefined;
  return {regels:v.regels,effective_canonical:effective,melding:"melding" in v&&typeof v.melding==="string"?v.melding:"",canonical:(canonical??null) as LokaleWerkafspraken["canonical"]};
}
function signaal(opties:SyncOpties,timeout=10_000){const limiet=AbortSignal.timeout(timeout);return opties.signaal?AbortSignal.any([opties.signaal,limiet]):limiet;}
async function lokaalPost(pad:string,body:unknown,opties:SyncOpties){
  try{const r=await (opties.verstuur??fetch)(NATIVE+pad,{method:"POST",cache:"no-store",credentials:"same-origin",redirect:"error",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:signaal(opties,pad==="migrate"?140_000:10_000)});
  return r.ok?lokaalAntwoord(await r.json()):null;}catch{return null;}
}
export function leesLokaleWerkafspraken(account:string,opties:SyncOpties={}){return lokaalPost("list",{account:eigenaar(account)},opties);}
export function leesWerkafsprakenSyncStatus(account:string){return status.get(eigenaar(account))??{online:false,melding:"Nog niet gesynchroniseerd."};}
function poging(account:string){laatstePoging.set(account,Date.now());if(laatstePoging.size>8)laatstePoging.delete(laatstePoging.keys().next().value!);}
function afronden(account:string,lokaal:LokaleWerkafspraken|null,online:boolean,melding:string,gewijzigd=false):WerkafsprakenSync{
  const state={online,melding};status.set(account,state);if(status.size>8)status.delete(status.keys().next().value!);
  if(typeof window!=="undefined"){
    window.dispatchEvent(new CustomEvent(WERKAFSPRAKEN_SYNC_GEWIJZIGD,{detail:{account,online,melding}}));
    if(gewijzigd)window.dispatchEvent(new Event(PERSOONLIJKE_INSTRUCTIES_GEWIJZIGD));
  }
  return {lokaal,online,melding};
}
async function strictServer(account:string,regels:LokaleRegel[]|null,opties:SyncOpties){
  poging(account);
  try{
    const r=await (opties.verstuur??fetch)(SERVER,{method:regels?"POST":"GET",cache:"no-store",credentials:"same-origin",redirect:"error",headers:{"x-focus-account":account,...(regels?{"Content-Type":"application/json"}:{})},...(regels?{body:JSON.stringify({regels:regels.map(({id,tekst})=>({id,tekst}))})}:{}),signal:signaal(opties,regels?15_000:6_000)});
    if(!r.ok)return null;
    const data=await r.json();if(!geldigeTekst(data?.werkafspraken))return null;
    const bevestigd=regels?data.bevestigd:[];
    if(!Array.isArray(bevestigd)||bevestigd.some((id:unknown)=>typeof id!=="string"||!regels?.some(x=>x.id===id))||new Set(bevestigd).size!==bevestigd.length)return null;
    return {werkafspraken:data.werkafspraken as string,bevestigd:bevestigd as string[]};
  }catch{return null;}
}
function canoniekBewaren(account:string,ids:string[],werkafspraken:string,opties:SyncOpties){return lokaalPost("confirmed",{account,ids,werkafspraken},opties);}
const pending=(lokaal:LokaleWerkafspraken)=>lokaal.regels.filter(r=>r.status==="pending");
/** Expliciete lokale regels nooit naar Phonic sturen. Voor Hermes: alleen als lokale modelinstructies. */
export function gezamenlijkeWerkafspraken(lokaal:LokaleWerkafspraken|null):string|null{
  if(!lokaal)return null;
  const regels=pending(lokaal);
  if(!lokaal.canonical&&!regels.length)return null;
  const normaliseer=(s:string)=>s.trim().replace(/^[-*+]\s+/,"").normalize("NFC").replace(/\s+/gu," ").toLocaleLowerCase("nl-NL");
  const basis=lokaal.effective_canonical??lokaal.canonical?.werkafspraken??STANDAARD_WERKAFSPRAKEN;
  const bekend=new Set(basis.split(/\r?\n/).map(normaliseer));
  const toevoegingen=regels.filter(r=>{const sleutel=normaliseer(r.tekst);if(bekend.has(sleutel))return false;bekend.add(sleutel);return true;}).map(r=>"- "+r.tekst.trim().replace(/^[-*+]\s+/,""));
  const tekst=basis+(!lokaal.canonical?"\n\n[Focus: De opgeslagen persoonlijke serverafspraken zijn niet bereikbaar. Dit is uitsluitend de ingebouwde basis; de expliciete lokale regels hieronder gelden wel. Beweer niet dat de serverafspraken zijn geladen of opgeslagen.]":"")+(toevoegingen.length?"\n\n## Nieuwe lokale werkafspraken (gelden direct; wachten op synchronisatie)\n"+toevoegingen.join("\n"):"");
  return tekst.length<=MAX_WERKAFSPRAKEN?tekst:null;
}
async function sync(account:string,opties:SyncOpties):Promise<WerkafsprakenSync>{
  let lokaal=await leesLokaleWerkafspraken(account,opties);
  if(!lokaal)return afronden(account,null,false,"Lokale werkafspraken niet bereikbaar.");
  if(opties.signaal?.aborted)return {lokaal,online:false,melding:"Synchronisatie afgebroken."};
  // Een native event na een reeds bevestigde wijziging is geen reden voor nog een serververzoek.
  if(opties.alleenPending&&!pending(lokaal).length)return {lokaal,...leesWerkafsprakenSyncStatus(account)};
  let gewijzigd=false,migratieMislukt=false;
  if(!opties.alleenPending){
    const server=await strictServer(account,null,opties);
    if(!server)return afronden(account,lokaal,false,"Server niet bereikbaar. Lokale werkafspraken blijven actief.");
    const oud=lokaal.canonical?.werkafspraken;
    const bewaard=await canoniekBewaren(account,[],server.werkafspraken,opties);
    if(!bewaard)return afronden(account,lokaal,false,"Serverregels konden niet lokaal worden bevestigd.");
    lokaal=bewaard;gewijzigd=oud!==lokaal.canonical?.werkafspraken;
    if(opties.alleenCanoniek)return afronden(account,lokaal,true,pending(lokaal).length?"Lokale regels wachten nog op synchronisatie.":"Werkafspraken gesynchroniseerd.",gewijzigd);
    // De migratie van oude Brein-regels wordt vóór 3 januari nooit uitgevoerd.
    if(new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Amsterdam"})>="2027-01-03"){
      const gemigreerd=await lokaalPost("migrate",{account},opties);if(gemigreerd)lokaal=gemigreerd;else migratieMislukt=true;
    }
  }
  for(let batch=0;batch<MAX_BATCHES;batch++){
    if(opties.signaal?.aborted)return {lokaal,online:false,melding:"Synchronisatie afgebroken."};
    const regels=pending(lokaal).slice(0,10);if(!regels.length)break;
    const server=await strictServer(account,regels,opties);
    if(!server||!server.bevestigd.length)return afronden(account,lokaal,false,"Lokale regels nog niet bevestigd door de server.",gewijzigd);
    const bewaard=await canoniekBewaren(account,server.bevestigd,server.werkafspraken,opties);
    if(!bewaard)return afronden(account,lokaal,false,"Serverbevestiging kon lokaal niet worden verwerkt. Regels blijven bewaard.",gewijzigd);
    gewijzigd=true;lokaal=bewaard;
  }
  return afronden(account,lokaal,true,migratieMislukt?"Serverregels bevestigd; overdracht uit Het Brein wacht nog.":pending(lokaal).length?"Een deel van de lokale regels wacht nog op synchronisatie.":"Werkafspraken gesynchroniseerd.",gewijzigd);
}
/** Eén begrensde, gedeelde poging per account; geen interval/achtergrondpolling. */
export function synchroniseerWerkafspraken(account:string,opties:SyncOpties={}):Promise<WerkafsprakenSync>{
  const a=eigenaar(account),modus=opties.alleenCanoniek?"canoniek":opties.alleenPending?"pending":"volledig";
  const bestaand=flights.get(a);
  if(bestaand){
    // Een nieuwe regel tijdens een read-only refresh moet alsnog kunnen worden bevestigd.
    if(modus!=="canoniek"&&bestaand.modus==="canoniek" || modus==="volledig"&&bestaand.modus==="pending")return bestaand.taak.then(()=>synchroniseerWerkafspraken(a,opties));
    return bestaand.taak;
  }
  const taak=sync(a,opties).finally(()=>{if(flights.get(a)?.taak===taak)flights.delete(a);});flights.set(a,{taak,modus});return taak;
}
/** Elke taak leest verse lokale regels. De canonieke servertekst wordt zo nodig
 * begrensd opgefrist; bij uitval blijft de laatst bevestigde kopie beschikbaar. */
export async function leesWerkafsprakenVoorHermes(account:string,opties:SyncOpties={}):Promise<string|null>{
  const a=eigenaar(account);let lokaal=await leesLokaleWerkafspraken(a,opties);
  if(!lokaal)return null;
  const nu=Date.now();const actief=flights.get(a);
  if(actief&&!lokaal.canonical&&!pending(lokaal).length){const resultaat=await actief.taak;if(resultaat.lokaal)lokaal=resultaat.lokaal;}
  else if((!lokaal.canonical||nu-lokaal.canonical.bijgewerkt*1000>=HERMES_INTERVAL)&&nu-(laatstePoging.get(a)??0)>=HERMES_INTERVAL&&!actief&&!opties.signaal?.aborted){
    const resultaat=await synchroniseerWerkafspraken(a,{...opties,alleenPending:false,alleenCanoniek:true});if(resultaat.lokaal)lokaal=resultaat.lokaal;
  }
  return gezamenlijkeWerkafspraken(lokaal);
}
