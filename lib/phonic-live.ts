"use client";
import {useSyncExternalStore} from "react";
import type {HermesSnapshot} from "./sam-hermes";

export const PHONIC_CONFIG_EVENT="gskin:phonic-config";
export const PHONIC_START_EVENT="gskin:phonic-start";
export const PHONIC_STOP_EVENT="gskin:phonic-stop";
export type PhonicConfig={enabled:boolean;wake:boolean;delen:boolean;memory:boolean;mobile:boolean;voice:string;limitMinutes:number;resetDay:number};
export const PHONIC_DEFAULT:PhonicConfig={enabled:false,wake:false,delen:false,memory:true,mobile:false,voice:"sabrina",limitMinutes:400,resetDay:1};
const configKey=(account:string)=>"gskin-phonic-config-v1:"+account.trim().toLowerCase();
export function leesPhonicConfig(account:string):PhonicConfig {
  try {
    const raw=JSON.parse(localStorage.getItem(configKey(account))??"{}");
    return {enabled:raw.enabled===true,wake:raw.wake===true,delen:raw.delen===true,memory:raw.memory!==false,mobile:raw.mobile===true,
      voice:typeof raw.voice==="string"&&/^[\w-]{1,100}$/.test(raw.voice)?raw.voice:PHONIC_DEFAULT.voice,
      limitMinutes:Number.isInteger(raw.limitMinutes)?Math.max(1,Math.min(428,raw.limitMinutes)):400,
      resetDay:Number.isInteger(raw.resetDay)?Math.max(1,Math.min(31,raw.resetDay)):1};
  }catch{return {...PHONIC_DEFAULT};}
}
export function bewaarPhonicConfig(account:string,patch:Partial<PhonicConfig>){
  const cfg={...leesPhonicConfig(account),...patch};
  localStorage.setItem(configKey(account),JSON.stringify(cfg));
  window.dispatchEvent(new CustomEvent(PHONIC_CONFIG_EVENT,{detail:{account}}));
  return cfg;
}
export async function phonicPost<T=any>(pad:string,body:unknown,signaal?:AbortSignal):Promise<T>{
  const r=await fetch("/native/phonic/"+pad,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),credentials:"same-origin",cache:"no-store",redirect:"error",signal:signaal??AbortSignal.timeout(15000)});
  const d=await r.json().catch(()=>null);
  if(!r.ok)throw Error(typeof d?.error==="string"?d.error:"Lokale Phonic-verbinding niet beschikbaar.");
  return d as T;
}
export async function phonicStatus(account:string,resetDay:number,signal?:AbortSignal,limitMinutes?:number){
  const r=await fetch("/native/phonic/status?"+new URLSearchParams({account,reset_day:String(resetDay),...(limitMinutes===undefined?{}:{limit_minutes:String(limitMinutes)})}),{cache:"no-store",signal:signal??AbortSignal.timeout(8000)});
  if(!r.ok)throw Error("Phonic-status niet beschikbaar.");
  const data=await r.json();if(!data||(typeof data.configured!=="boolean"&&!(data.configured===null&&data.credential_state==="unavailable"))||!data.state||typeof data.state.active!=="boolean")throw Error("Phonic-status niet bevestigd.");
  return data as {configured:boolean|null;credential_state?:"ready"|"locked"|"missing"|"unavailable";usage_available?:boolean;usage_error?:string;used_seconds?:number;connected_seconds?:number;estimated_seconds?:number;daily_connected_seconds?:number;daily_conservative_seconds?:number;daily_notice_id?:string|null;daily_history_eligible?:boolean;daily_history_imported?:boolean;daily_historical_minimum_seconds?:number;daily_history_first_at?:string;daily_history_last_at?:string;daily_history_calls?:number;topup_registered_cents?:number;topup_registered_seconds?:number;topup_next_reset_at?:string;daily_silence_enabled?:boolean;daily_auto_speech_paused?:boolean;daily_estimated_seconds?:number;daily_target_seconds?:number;daily_reset_at?:string;daily_usage_available_since?:string;usage_is_estimate?:boolean;state:PhonicState;model:string;price_per_minute_usd:number;starter_credits_usd:number};
}
export async function phonicRemotePost<T=any>(pad:"config"|"pair",body:unknown,signaal?:AbortSignal):Promise<T>{
  const r=await fetch("/native/phonic-remote/"+pad,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),credentials:"same-origin",cache:"no-store",redirect:"error",signal:signaal??AbortSignal.timeout(10000)});
  const d=await r.json().catch(()=>null);if(!r.ok)throw Error(d?.error??"Mobiele koppeling niet bereikbaar.");return d as T;
}
export type PhonicState={screenWaiting?:boolean;remote?:boolean;callback?:boolean;state:"idle"|"armed"|"wake"|"connecting"|"listening"|"thinking"|"speaking"|"error";active:boolean;armed:boolean;message?:string};
const initial:PhonicState={state:"idle",active:false,armed:false};
let state:PhonicState=initial;
const listeners=new Set<()=>void>();
export const abonneerPhonic=(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn);};};
export const leesPhonicState=()=>state;
export function zetPhonicState(next:PhonicState){state=next;listeners.forEach(f=>f());}
export function usePhonicState(){return useSyncExternalStore(abonneerPhonic,leesPhonicState,()=>initial);}
export const isPhonicActief=()=>state.active;
let meter={gemiddeld:-160,piek:-160,moment:0};
export function zetPhonicMeter(gemiddeld:number,piek:number){meter={gemiddeld,piek,moment:performance.now()};}
export function leesPhonicMeter(){return performance.now()-meter.moment<200?meter:{gemiddeld:-160,piek:-160};}
export function startPhonic(){window.dispatchEvent(new Event(PHONIC_START_EVENT));}
export function stopPhonic(){window.dispatchEvent(new Event(PHONIC_STOP_EVENT));}

// The documented $0.07/min Starter price. Input is estimated billable time,
// excluding measured discounts; not the provider's actual bill.
export function budgetPhonic(seconds:number,limitMinutes=400,nominal=30){
  const spent=Math.max(0,Number.isFinite(seconds)?seconds:0)/60*.07;
  return {spent,remaining:Math.max(0,nominal-spent),limit:limitMinutes*.07,ratio:Math.min(1,spent/nominal),minutes:Math.max(0,seconds)/60};
}
export function phonicResetDatum(resetDay:number,now=new Date()){
  const days=(y:number,m:number)=>new Date(Date.UTC(y,m+1,0)).getUTCDate();
  let y=now.getUTCFullYear(),m=now.getUTCMonth();
  const current=new Date(Date.UTC(y,m,Math.min(resetDay,days(y,m))));
  if(now>=current){m++;if(m===12){m=0;y++;}}
  return new Date(Date.UTC(y,m,Math.min(resetDay,days(y,m))));
}

type Kategorie="agenda"|"taken"|"mail"|"facturen"|"afval"|"weer";
const categorieen:Kategorie[]=["agenda","taken","mail","facturen","afval","weer"];
const schoon=(v:unknown)=>typeof v==="string"?v.replace(/https?:\/\/\S+|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/gi,"").trim().slice(0,120):undefined;
const dagPlus=(dag:string)=>{const d=new Date(dag+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10)};
const uur=(v:unknown)=>typeof v==="string"&&/^\d{2}:\d{2}/.test(v)?v.slice(0,5):undefined;
const kortDatum=(v:unknown)=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}/.test(v)?v.slice(0,10):undefined;
function tijd(v:unknown,rr:Record<string,unknown>){
  if(typeof v==="string"&&Number.isFinite(Date.parse(v)))return new Intl.DateTimeFormat("nl-NL",{timeZone:"Europe/Amsterdam",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(v));
  const h=Number(rr.uur),m=Number(rr.minuut);return Number.isInteger(h)&&h>=0&&h<24&&Number.isInteger(m)&&m>=0&&m<60?`${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}`:undefined;
}
export type PhonicBronResultaat={beschikbaar:boolean;bron?:string;dag?:string;periode?:string;items?:unknown[];overige?:number;reden?:string};
export function phonicBron(snapshot:HermesSnapshot|undefined,parameters:unknown,delen:boolean,nu=new Date()):PhonicBronResultaat {
  if(!delen)return {beschikbaar:false,reden:"Focus-gegevens delen is uitgeschakeld."};
  if(!snapshot||typeof parameters!=="object"||!parameters)return {beschikbaar:false,reden:"Geen actuele lokale Focus-momentopname."};
  const p=parameters as Record<string,unknown>,cat=p.categorie as Kategorie,periode=p.periode;
  if(!categorieen.includes(cat)||!["vandaag","morgen","open"].includes(String(periode)))return {beschikbaar:false,reden:"Ongeldige categorie of periode."};
  const dag=nu.toLocaleDateString("sv-SE",{timeZone:"Europe/Amsterdam"});
  if(snapshot.dag!==dag)return {beschikbaar:false,reden:"De lokale momentopname is niet van vandaag."};
  if(snapshot[`${cat}Beschikbaar` as keyof HermesSnapshot]!==true)return {beschikbaar:false,reden:"Deze bron is niet bevestigd beschikbaar."};
  const doel=periode==="morgen"?dagPlus(dag):dag;
  const rows=(snapshot[cat]??[]) as Record<string,unknown>[];
  if(cat==="weer"){
    const r=rows.find(r=>r?.datum===doel);if(!r)return {beschikbaar:false,reden:`Geen actuele weersverwachting voor ${periode==="morgen"?"morgen":"vandaag"}.`};
    return {beschikbaar:true,bron:"Open-Meteo; lokale actuele weersverwachting",dag,periode:periode==="morgen"?"morgen":"vandaag",items:[r],overige:0};
  }
  const items=rows.flatMap<Record<string,unknown>>(r=>{
    if(cat==="agenda"){
      if(r.datum!==doel&&periode!=="open")return [];
      if(periode==="vandaag"&&typeof r.einde==="string"&&Date.parse(r.einde)<=nu.getTime())return [];
      return [{titel:schoon(r.titel),datum:kortDatum(r.datum),tijd:r.heleDag?"hele dag":tijd(r.start,r)}];
    }
    if(cat==="taken"){
      if(r.afgehandeld||periode!=="open"&&r.datum!==doel)return [];
      return [{titel:schoon(r.titel),datum:kortDatum(r.datum),tijd:uur(r.tijd)}];
    }
    if(cat==="mail"){
      if(r.factuur||!["reply_needed","action_needed"].includes(String(r.beoordeling)))return [];
      if(periode==="morgen"&&kortDatum(r.deadline)!==doel)return [];
      if(periode==="vandaag"&&(kortDatum(r.deadline)??doel)>doel)return [];
      return [{afzender:schoon(r.afzender),onderwerp:schoon(r.onderwerp),actie:schoon(r.actie),deadline:kortDatum(r.deadline)}];
    }
    if(cat==="facturen"){
      const vervalt=kortDatum(r.vervalt);if(!vervalt||periode==="vandaag"&&vervalt>doel||periode==="morgen"&&vervalt!==doel)return [];
      return [{leverancier:schoon(r.leverancier),vervalt,status:r.status==="open_per_sender"?"staat volgens afzender open":"controleer betaalstatus"}];
    }
    if(cat==="afval"){
      if(periode!=="open"&&r.datum!==doel)return [];
      return [{bak:schoon(r.bak),datum:kortDatum(r.datum)}];
    }
    return [];
  });
  const beperkt=items.slice(0,8);
  while(JSON.stringify(beperkt).length>3000)beperkt.pop();
  return {beschikbaar:true,bron:"lokale Focus-momentopname; geen nieuwe zoekactie",dag,periode:String(periode),items:beperkt,overige:Math.max(0,items.length-beperkt.length)};
}
