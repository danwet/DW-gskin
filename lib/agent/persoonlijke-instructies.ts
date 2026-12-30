import "server-only";

import { supabaseReadJson } from "../supabase/kv";
import {
  normaliseerPersoonlijkeInstructies,
  type PersoonlijkeInstructies,
} from "../persoonlijke-instructies";

const sleutel = (userId: string) => `persoonlijke-instructies:${userId}`;

export async function leesPersoonlijkeInstructies(userId: string): Promise<PersoonlijkeInstructies> {
  const doc = await supabaseReadJson("dw_user_state", "user_id", sleutel(userId));
  if (!doc.ok || !doc.value) return normaliseerPersoonlijkeInstructies(null);
  return normaliseerPersoonlijkeInstructies(doc.value);
}

// Automatic work agreements may only amend the verified canonical document.
// This deliberately does not use leesPersoonlijkeInstructies: its defaults are
// suitable for initial UI rendering, not for modifying an existing owner row.
export type AutomatischeRegel = { id: string; tekst: string };
export type CanoniekeWerkafspraken = { werkafspraken: string; bijgewerkt: string | null };
export class AutomatischeWerkafsprakenFout extends Error {
  status: 400 | 409 | 422 | 503;
  constructor(status: 400 | 409 | 422 | 503, message: string) { super(message); this.status = status; }
}
export const MAX_AFSPRAKEN = 100_000;
const AUTO_KOP = "## Nieuwe werkafspraken van Sam";
export function valideerAutomatischeRegels(invoer: unknown): AutomatischeRegel[] {
  const fout=()=>new AutomatischeWerkafsprakenFout(400,"Ongeldige automatische werkafspraken.");
  if(!invoer || typeof invoer !== "object" || Array.isArray(invoer) || Object.keys(invoer).length !== 1) throw fout();
  const regels=(invoer as Record<string,unknown>).regels;
  if(!Array.isArray(regels)||regels.length<1||regels.length>10)throw fout();
  const ids=new Set<string>();
  return regels.map(r=>{
    if(!r||typeof r!=="object"||Array.isArray(r)||Object.keys(r).length!==2||typeof r.id!=="string"||!/^[A-Za-z0-9_-]{1,100}$/.test(r.id)||ids.has(r.id)||typeof r.tekst!=="string"||r.tekst.length>500||/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(r.tekst))throw fout();
    const tekst=r.tekst.trim();
    if(!tekst||/^#{1,6}\s/.test(tekst)||/^[-*+]\s/.test(tekst))throw fout();
    ids.add(r.id);return {id:r.id,tekst};
  });
}
const vergelijkRegel=(s:string)=>s.trim().replace(/^[-*+]\s+/,"").normalize("NFC").replace(/\s+/gu," ").toLocaleLowerCase("nl-NL");
function bevatRegels(tekst:string,regels:AutomatischeRegel[]):boolean {
  const bestaand=new Set(tekst.split(/\r?\n/).map(vergelijkRegel));
  return regels.every(r=>bestaand.has(vergelijkRegel(r.tekst)));
}
export function voegAutomatischeRegelsToe(tekst:string,regels:AutomatischeRegel[]):string {
  if(tekst.length>MAX_AFSPRAKEN)throw new AutomatischeWerkafsprakenFout(422,"De werkafspraken zijn te lang; niets gewijzigd.");
  const bestaand=new Set(tekst.split(/\r?\n/).map(vergelijkRegel));
  const nieuw:string[]=[];
  for(const regel of regels){const n=vergelijkRegel(regel.tekst);if(!bestaand.has(n)){bestaand.add(n);nieuw.push("- "+regel.tekst);}}
  if(!nieuw.length)return tekst;
  const nl=tekst.includes("\r\n")?"\r\n":"\n";
  const blok=nieuw.join(nl)+nl;
  const kop=new RegExp("^"+AUTO_KOP+"[ \\t]*(?:\\r?\\n|$)","mi").exec(tekst);
  let volgende:string;
  if(!kop){
    const scheiding=tekst.length?(tekst.endsWith(nl+nl)?"":tekst.endsWith(nl)?nl:nl+nl):"";
    volgende=tekst+scheiding+AUTO_KOP+nl+blok;
  }else{
    const start=kop.index+kop[0].length;
    const rest=tekst.slice(start);
    const volgendeKop=/^#{1,2}\s+/m.exec(rest);
    const einde=volgendeKop?start+volgendeKop.index:tekst.length;
    const voor=tekst.slice(0,einde),na=tekst.slice(einde);
    // Preserve all existing bytes; only insert lines at the section boundary.
    volgende=voor+(voor.endsWith(nl)?"":nl)+blok+(na?nl:"")+na;
  }
  if(volgende.length>MAX_AFSPRAKEN)throw new AutomatischeWerkafsprakenFout(422,"De werkafspraken zijn te lang; niets gewijzigd.");
  return volgende;
}

type CanoniekeRij = { data: Record<string,unknown> & {werkafspraken:string;persoonlijkeDetails:string}; updated_at:string };
type WerkafsprakenStore = { lees:()=>Promise<unknown>; wijzig:(oud:CanoniekeRij,nieuw:CanoniekeRij)=>Promise<boolean> };
type HandmatigeStore = WerkafsprakenStore & { voegToe:(nieuw:CanoniekeRij)=>Promise<boolean> };
function strictRij(waarde:unknown):CanoniekeRij {
  const rij=waarde as Record<string,unknown>|null;
  const data=rij?.data as Record<string,unknown>|null;
  if(!rij||!data||typeof data!=="object"||Array.isArray(data)||typeof data.werkafspraken!=="string"||typeof data.persoonlijkeDetails!=="string"||typeof rij.updated_at!=="string"||!Number.isFinite(Date.parse(rij.updated_at)))throw new AutomatischeWerkafsprakenFout(503,"De bestaande persoonlijke instellingen zijn niet bevestigd beschikbaar; niets gewijzigd.");
  if(data.werkafspraken.length>MAX_AFSPRAKEN)throw new AutomatischeWerkafsprakenFout(422,"De werkafspraken zijn te lang; niets gewijzigd.");
  return rij as CanoniekeRij;
}
const canoniek=(rij:CanoniekeRij):CanoniekeWerkafspraken=>({werkafspraken:rij.data.werkafspraken,bijgewerkt:typeof rij.data.bijgewerkt==="string"?rij.data.bijgewerkt:null});
export async function schrijfAutomatischeRegelsCas(store:WerkafsprakenStore,regels:AutomatischeRegel[]):Promise<CanoniekeWerkafspraken & {bevestigd:string[]}> {
  // Maximum two CAS attempts. A read failure never yields a write attempt.
  for(let poging=0;poging<2;poging++){
    const oud=strictRij(await store.lees());
    const werkafspraken=voegAutomatischeRegelsToe(oud.data.werkafspraken,regels);
    if(werkafspraken===oud.data.werkafspraken)return {...canoniek(oud),bevestigd:regels.map(r=>r.id)};
    const bijgewerkt=new Date(Math.max(Date.now(),Date.parse(oud.updated_at)+1)).toISOString();
    const nieuw={data:{...oud.data,werkafspraken,bijgewerkt},updated_at:bijgewerkt};
    if(!await store.wijzig(oud,nieuw))continue;
    const opnieuw=strictRij(await store.lees());
    if(bevatRegels(opnieuw.data.werkafspraken,regels))return {...canoniek(opnieuw),bevestigd:regels.map(r=>r.id)};
    // A concurrent edit after our successful write is never overwritten by
    // this same request. The client can keep the proposal pending.
    throw new AutomatischeWerkafsprakenFout(409,"De werkafspraken zijn intussen gewijzigd; geen bevestiging gegeven.");
  }
  throw new AutomatischeWerkafsprakenFout(409,"De werkafspraken zijn intussen gewijzigd; probeer later opnieuw.");
}
async function canonicalStore(userId:string):Promise<HandmatigeStore>{
  const {createServerSupabaseClient}=await import("../supabase/client");
  const client=createServerSupabaseClient();
  if(!client)throw new AutomatischeWerkafsprakenFout(503,"Persoonlijke instellingen zijn niet bereikbaar.");
  const key=sleutel(userId);
  return {
    async lees(){
      const {data,error}=await client.from("dw_user_state").select("data,updated_at").eq("user_id",key).maybeSingle();
      if(error)throw new AutomatischeWerkafsprakenFout(503,"Persoonlijke instellingen konden niet worden gelezen.");
      return data;
    },
    async wijzig(oud,nieuw){
      const {data,error}=await client.from("dw_user_state").update(nieuw).eq("user_id",key).eq("updated_at",oud.updated_at).select("user_id");
      if(error)throw new AutomatischeWerkafsprakenFout(503,"Persoonlijke instellingen konden niet worden opgeslagen.");
      return data?.length===1;
    },
    async voegToe(nieuw){
      const {error}=await client.from("dw_user_state").insert({user_id:key,...nieuw});
      if(error?.code==="23505")return false;
      if(error)throw new AutomatischeWerkafsprakenFout(503,"Persoonlijke instellingen konden niet worden opgeslagen.");
      return true;
    }
  };
}
export async function leesCanoniekeWerkafspraken(userId:string):Promise<CanoniekeWerkafspraken>{
  const store=await canonicalStore(userId);
  return canoniek(strictRij(await store.lees()));
}
export async function bewaarAutomatischeWerkafspraken(userId:string,regels:AutomatischeRegel[]){
  return schrijfAutomatischeRegelsCas(await canonicalStore(userId),regels);
}

// Open the original row BEFORE running the potentially slow manual AI edit.
// A subsequent automatic or manual change invalidates this exact version.
export async function openHandmatigeInstructies(store:HandmatigeStore){
  const kandidaat=await store.lees();
  const oud=kandidaat===null?null:strictRij(kandidaat);
  const huidig=normaliseerPersoonlijkeInstructies(oud?.data??null);
  return {huidig,async bewaar(waarden:Pick<PersoonlijkeInstructies,"werkafspraken"|"persoonlijkeDetails">):Promise<PersoonlijkeInstructies>{
    if(waarden.werkafspraken.length>MAX_AFSPRAKEN)throw new AutomatischeWerkafsprakenFout(422,"De werkafspraken zijn te lang; niets gewijzigd.");
    const bijgewerkt=new Date(Math.max(Date.now(),oud?Date.parse(oud.updated_at)+1:0)).toISOString();
    const nieuw:CanoniekeRij={data:{...oud?.data,...waarden,bijgewerkt},updated_at:bijgewerkt};
    // Only a successful read of a missing row permits first-time creation,
    // never an unavailable read and never an upsert that could clobber it.
    const geslaagd=oud?await store.wijzig(oud,nieuw):await store.voegToe(nieuw);
    if(!geslaagd)throw new AutomatischeWerkafsprakenFout(409,"De instellingen zijn intussen gewijzigd. Laad de actuele versie opnieuw voordat je opslaat.");
    const controle=strictRij(await store.lees());
    if(controle.data.werkafspraken!==waarden.werkafspraken||controle.data.persoonlijkeDetails!==waarden.persoonlijkeDetails||controle.data.bijgewerkt!==bijgewerkt)throw new AutomatischeWerkafsprakenFout(409,"De opgeslagen instellingen zijn intussen gewijzigd. Laad de actuele versie opnieuw.");
    return {werkafspraken:waarden.werkafspraken,persoonlijkeDetails:waarden.persoonlijkeDetails,bijgewerkt};
  }};
}
export async function leesHandmatigeInstructiesVoorOpslag(userId:string){return openHandmatigeInstructies(await canonicalStore(userId));}
export async function bewaarPersoonlijkeInstructies(userId:string,waarden:Pick<PersoonlijkeInstructies,"werkafspraken"|"persoonlijkeDetails">){return (await leesHandmatigeInstructiesVoorOpslag(userId)).bewaar(waarden);}
