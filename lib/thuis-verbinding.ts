"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { abonneerSchermLock } from "./achtergrond-poll";
import type { HueLamp } from "./hue";

export type ThuisVerbinding = { hue: boolean; sonos: boolean; lampen: HueLamp[] };
const lokaalAdres = "http://127.0.0.1:47183";

export function thuisWebVerzoek(pad: string, opties: RequestInit = {}) {
  const headers = new Headers(opties.headers);
  headers.set("x-gskin-thuis", "1");
  const verzoek = {
    ...opties, headers, credentials: "omit", cache: "no-store",
    targetAddressSpace: "loopback",
  } satisfies RequestInit & {targetAddressSpace: string};
  return fetch(lokaalAdres + "/native/thuis-web" + pad, verzoek);
}

export function useThuisVerbinding(desktop:boolean,actief:boolean,ip:string,sleutel:string,ids:number[],snelHue=false,account=""){
 const a=ids[0],b=ids[1];const scope=useMemo(()=>({desktop,account:account.trim().toLowerCase(),ip:ip.trim(),sleutel:sleutel.trim(),a,b}),[desktop,account,ip,sleutel,a,b]);
 const [entry,zetEntry]=useState<{scope:typeof scope;status:ThuisVerbinding}|null>(null);
 const snel=useRef(snelHue);snel.current=snelHue;const snelBediening=useRef<()=>void>(()=>{});
 useEffect(()=>{
  if(!actief||!scope.account)return;
  if(!desktop&&/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)){zetEntry({scope,status:{hue:false,sonos:false,lampen:[]}});return;}
  let gestopt=false,locked=desktop,timer:number|undefined,hueTimer:number|undefined,controller:AbortController|undefined,hueController:AbortController|undefined,fouten=0,opnieuw=false,laatsteAlgemeen=0,laatsteHue=0;
  const hueBasis=desktop&&!!scope.ip&&!!scope.sleutel&&!!a&&!!b;
  const mag=()=>!gestopt&&!locked&&!document.hidden;
  const zet=(f:(vorig:ThuisVerbinding|null)=>ThuisVerbinding)=>{if(mag())zetEntry(e=>({scope,status:f(e?.scope===scope?e.status:null)}));};
  const plan=()=>{window.clearTimeout(timer);if(mag())timer=window.setTimeout(()=>void laad(),Math.max(0,30_000-(Date.now()-laatsteAlgemeen)));};
  const laad=async(force=false)=>{
   if(!mag())return;if(controller){if(force)opnieuw=true;return;}if(!force&&Date.now()-laatsteAlgemeen<30_000){plan();return;}
   window.clearTimeout(timer);const c=new AbortController();controller=c;laatsteAlgemeen=Date.now();const timeout=window.setTimeout(()=>c.abort(),10_000);
   try{const response=desktop?await fetch('/native/thuis',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({account,hue:scope.ip&&scope.sleutel&&a&&b?{ip:scope.ip,sleutel:scope.sleutel,ids:[a,b]}:null}),signal:c.signal,cache:'no-store'}):await thuisWebVerzoek('',{signal:c.signal});if(!response.ok)throw Error();const data=await response.json() as ThuisVerbinding;if(controller!==c||c.signal.aborted||!mag())return;fouten=0;if(Array.isArray(data.lampen)&&data.lampen.length===2)laatsteHue=Date.now();zet(()=>({hue:data.hue===true,sonos:data.sonos===true,lampen:Array.isArray(data.lampen)?data.lampen:[]}));}
   catch{if(controller===c&&mag()){fouten++;zet(v=>v&&(v.hue||v.sonos)&&fouten<2?v:{hue:false,sonos:false,lampen:[]});}}
   finally{window.clearTimeout(timeout);if(controller===c){controller=undefined;if(mag()){const forceAgain=opnieuw;opnieuw=false;if(forceAgain)void laad(true);else plan();}}}
  };
  const laadHue=async(force=false)=>{
   if(!hueBasis||!mag()||hueController||(!force&&(controller||Date.now()-laatsteHue<6_000)))return;
   const c=new AbortController();hueController=c;laatsteHue=Date.now();const timeout=window.setTimeout(()=>c.abort(),5_000);
   try{const r=await fetch('/native/hue/lampen',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ip:scope.ip,sleutel:scope.sleutel}),signal:c.signal,cache:'no-store'});if(!r.ok)return;const data=await r.json() as {lampen?:HueLamp[]};const alle=Array.isArray(data.lampen)?data.lampen:[],lampen=[a,b].map(id=>alle.find(l=>l.id===id)).filter((l):l is HueLamp=>!!l);if(hueController===c&&!c.signal.aborted&&lampen.length===2)zet(v=>v?{...v,hue:true,lampen}:{hue:true,sonos:false,lampen});}catch{/* Algemene verbindingscheck bepaalt beschikbaarheid. */}
   finally{window.clearTimeout(timeout);if(hueController===c)hueController=undefined;}
  };
  const snelInstellen=()=>{window.clearInterval(hueTimer);hueTimer=undefined;if(hueBasis&&mag()&&snel.current){void laadHue();hueTimer=window.setInterval(()=>void laadHue(),6_000);}};
  snelBediening.current=snelInstellen;
  const vernieuw=()=>{void laad(true);if(hueBasis)void laadHue(true);};
  const pauze=()=>{window.clearTimeout(timer);window.clearInterval(hueTimer);const c=controller,h=hueController;controller=undefined;hueController=undefined;opnieuw=false;c?.abort();h?.abort();};
  const zicht=()=>{if(!mag()){pauze();return;}void laad();snelInstellen();};
  const unlock=desktop?abonneerSchermLock(v=>{locked=v;if(v){pauze();zetEntry(e=>e?.scope===scope?null:e);laatsteAlgemeen=0;laatsteHue=0;}else zicht();}):()=>{};
  window.addEventListener('gskin2:thuis-verbinding',vernieuw);document.addEventListener('visibilitychange',zicht);window.addEventListener('focus',zicht);if(!desktop)zicht();
  return()=>{gestopt=true;pauze();unlock();if(snelBediening.current===snelInstellen)snelBediening.current=()=>{};window.removeEventListener('gskin2:thuis-verbinding',vernieuw);document.removeEventListener('visibilitychange',zicht);window.removeEventListener('focus',zicht);};
 },[scope,actief]);
 useEffect(()=>{snelBediening.current();},[snelHue]);
 return actief&&entry?.scope===scope?entry.status:null;
}
