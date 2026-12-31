"use client";
import {useSyncExternalStore} from "react";
import {phonicDagBudget} from "./phonic-budget";
import {abonneerPhonic,leesPhonicConfig,leesPhonicState,phonicStatus,PHONIC_CONFIG_EVENT} from "./phonic-live";
import {abonneerSchermLock} from "./achtergrond-poll";
const norm=(s:string)=>s.trim().toLowerCase();
const empty={owner:"",budget:null as ReturnType<typeof phonicDagBudget>,known:false,enabled:true,paused:false,notice:null as string|null};
let state=empty,stop:()=>void=()=>{},refresh:()=>void=()=>{};
const listeners=new Set<()=>void>();
function publish(next:typeof empty){state=next;listeners.forEach(f=>f());}
export const abonneerPhonicDag=(f:()=>void)=>{listeners.add(f);return()=>{listeners.delete(f);};};
export const leesPhonicDag=()=>state;
export const usePhonicDag=()=>useSyncExternalStore(abonneerPhonicDag,leesPhonicDag,()=>empty);
const storageKey=(owner:string)=>"gskin-phonic-day-notice:"+norm(owner);
const ackMemory=new Map<string,string>();
function acked(owner:string,id:string){try{return localStorage.getItem(storageKey(owner))===id||ackMemory.get(owner)===id;}catch{return ackMemory.get(owner)===id;}}
export function phonicDagMeldingGelezen(account:string){if(norm(account)!==state.owner||!state.notice)return;ackMemory.set(state.owner,state.notice);try{localStorage.setItem(storageKey(state.owner),state.notice);}catch{}publish({...state,notice:null});}
export function geldigePhonicDagMelding(id:unknown,reset:number,now:number){if(typeof id!=="string"||!/^\d{10}$/.test(id))return false;const start=Number(id)*1000;return start<=now&&now<reset&&reset-start>=23*3600000&&reset-start<=25*3600000;}
export function phonicDagPauze(account:string){return norm(account)===state.owner&&leesPhonicConfig(account).enabled&&state.known&&state.enabled&&state.paused&&!!state.budget&&state.budget.reset>Date.now();}
export function phonicDagStil(account:string){return norm(account)===state.owner&&leesPhonicConfig(account).enabled&&state.enabled&&(!state.known||!state.budget||state.budget.reset<=Date.now()||state.paused);}
export function verversPhonicDag(){refresh();}
export function zetPhonicDagBeleid(account:string,enabled:boolean){if(norm(account)===state.owner){publish({...state,enabled,paused:enabled&&(state.budget?.ratio??0)>=1});refresh();}}
export function zetPhonicDagAccount(account:string){
 const owner=norm(account);if(owner===state.owner)return;stop();publish({...empty,owner});refresh=()=>{};if(!owner)return;
 let alive=true,locked=true,c:AbortController|null=null,timer:number|undefined,wasActive=leesPhonicState().active,revision=0;
 const visible=()=>alive&&!locked&&document.visibilityState==="visible";
 const clear=()=>{c?.abort();c=null;window.clearTimeout(timer);};
 const schedule=(ms:number)=>{window.clearTimeout(timer);if(visible())timer=window.setTimeout(load,ms);};
 const accept=(raw:Record<string,unknown>,crossing=false)=>{const budget=phonicDagBudget(raw);if(!budget)return false;const id=raw.daily_notice_id;const notice=geldigePhonicDagMelding(id,budget.reset,Date.now())&&!acked(owner,id as string)?id as string:null;publish({owner,budget,known:true,enabled:typeof raw.daily_silence_enabled==="boolean"?raw.daily_silence_enabled:state.enabled,paused:typeof raw.daily_auto_speech_paused==="boolean"?raw.daily_auto_speech_paused:state.enabled&&budget.ratio>=1,notice});return true;};
 function load(){if(!visible()||c||!leesPhonicConfig(owner).enabled)return;window.clearTimeout(timer);const controller=new AbortController();c=controller;const rev=revision;void phonicStatus(owner,leesPhonicConfig(owner).resetDay,AbortSignal.any([controller.signal,AbortSignal.timeout(8000)]),leesPhonicConfig(owner).limitMinutes).then(raw=>{if(!visible()||controller.signal.aborted||rev!==revision)return;if(!accept(raw as unknown as Record<string,unknown>))publish({...state,known:false,budget:null,notice:null});const now=Date.now(),month=Date.parse(raw.topup_next_reset_at??"");const dayDelay=state.budget?Math.max(1000,state.budget.reset-now+250):60_000;const next=Number.isFinite(month)?Math.min(dayDelay,Math.max(1000,month-now+250)):dayDelay;schedule(wasActive?Math.min(next,15_000):next);}).catch(()=>{if(visible()&&!controller.signal.aborted){if(!state.budget||state.budget.reset<=Date.now())publish({...state,known:false,budget:null,notice:null});schedule(60_000);}}).finally(()=>{if(c===controller)c=null;});}
 const wake=()=>{if(visible())load();else clear();};
 const config=()=>{if(!leesPhonicConfig(owner).enabled){clear();publish({...empty,owner});}else load();};
 const lock=abonneerSchermLock(v=>{locked=v;if(v){clear();}else load();});
 const live=abonneerPhonic(()=>{const active=leesPhonicState().active;if(active!==wasActive){wasActive=active;load();}});
 const event=(e:Event)=>{const v=(e as CustomEvent).detail;if(v?.type!=="daily_budget_crossed"||typeof v.account!=="string"||norm(v.account)!==owner)return;++revision;clear();accept({...v,usage_is_estimate:true,daily_notice_id:v.notice_id},true);load();};
 document.addEventListener("visibilitychange",wake);window.addEventListener("focus",wake);window.addEventListener(PHONIC_CONFIG_EVENT,config);window.addEventListener("gskin:phonic",event);refresh=()=>{++revision;clear();load();};
 stop=()=>{alive=false;clear();lock();live();document.removeEventListener("visibilitychange",wake);window.removeEventListener("focus",wake);window.removeEventListener(PHONIC_CONFIG_EVENT,config);window.removeEventListener("gskin:phonic",event);};
}
