"use client";
import {useEffect,useRef,useState} from "react";
import {useApp} from "./AppProvider";
import {useInbox} from "./AgentInbox";
import {annuleerHermesVragen,maakHermesSnapshot,zetHermesBasisSnapshot} from "@/lib/sam-hermes";
import {haalHvcLokaalAgenda,leesHvcLokaal} from "@/lib/phonic-afval";
import {AFVAL_BAKKEN,AFVAL_STANDAARD_URL,type AfvalAfspraak} from "@/lib/afvalkalender";
import {betaaltermijnen,samHerinneringen} from "@/lib/sam-bewaking";
import {registreerOchtendbriefing,speelSamHerinneringen} from "@/lib/sam-melding";
import {dashboardDate} from "@/lib/tasks/day";

function leesGemeld(account:string): Set<string> {
  try {const data=JSON.parse(localStorage.getItem("focus-sam-bewaking-v1:"+account)??"[]");return new Set(Array.isArray(data)?data.filter(v=>typeof v==="string"):[]);}
  catch{return new Set();}
}
function bewaarGemeld(account:string,sleutels:string[]) {
  const lijst=leesGemeld(account);sleutels.forEach(s=>lijst.add(s));
  try{localStorage.setItem("focus-sam-bewaking-v1:"+account,JSON.stringify([...lijst].slice(-300)));}catch{}
}

/** Blijft actief op alle Mac-schermen zolang Focus en Hermes aanstaan. */
export function useHermesBewaking() {
  const {desktop,settings,account,ready,brief,calendarError,weather}=useApp();
  const inbox=useInbox();
  const aan=desktop&&settings.hermesAan&&ready&&!!account?.email;
  const eigenaar=account?.email;
  const bronLog=useRef<{account:string;status:string}|null>(null);
  useEffect(()=>{
    if(!aan||!eigenaar||inbox.loading)return;
    const status=inbox.error?"unavailable":"available";
    if(bronLog.current?.account===eigenaar&&bronLog.current.status===status)return;
    const c=new AbortController();let busy=false;
    const meld=async()=>{if(busy||c.signal.aborted||document.visibilityState!=="visible")return;busy=true;
      try{const results=await Promise.all(["mail","betalingen"].map(role=>fetch("/native/office",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:eigenaar,action:"source_status",role,status}),signal:AbortSignal.any([c.signal,AbortSignal.timeout(6000)])})));if(!c.signal.aborted&&results.every(r=>r.ok))bronLog.current={account:eigenaar,status};}
      catch{/* Local session or screen guard may still be starting. Retry without fetching more mail. */}finally{busy=false;}
    };
    void meld();const timer=window.setInterval(()=>{if(bronLog.current?.account!==eigenaar||bronLog.current.status!==status)void meld();},60_000);return()=>{c.abort();clearInterval(timer);};
  },[aan,eigenaar,inbox.loading,inbox.error]);
  useEffect(()=>()=>annuleerHermesVragen(),[aan,eigenaar]);
  const [klok,zetKlok]=useState(Date.now);
  const [afval,zetAfval]=useState<{account:string;config:string;opgehaald:number;afspraken:AfvalAfspraak[]}|null>(null);
  const config=JSON.stringify([settings.afvalPostcode,settings.afvalHuisnummer,settings.afvalUrl,settings.afvalBakken]);
  useEffect(()=>{
    if(!aan||!eigenaar)return;
    const controller=new AbortController();
    const [postcode,huisnummer,url,bakken]=JSON.parse(config) as [string,string,string,string[]];
    if(!postcode?.trim()||!huisnummer?.trim()||!bakken?.length){zetAfval(null);return;}
    let laatst=0,bezig=false;
    const laad=async()=>{
      if(bezig||Date.now()-laatst<6*3600000)return;
      bezig=true;
      try{
        const hvc=leesHvcLokaal(eigenaar);
        let data:{afspraken:AfvalAfspraak[];error?:string}|null=null;
        if(hvc){
          const rows=await haalHvcLokaalAgenda(hvc,dashboardDate(new Date()),fetch,controller.signal);
          data={afspraken:rows.flatMap(r=>{const b=AFVAL_BAKKEN.find(b=>b.id===r.bakId);return b?[{...r,bak:b.bak,label:b.label,kleur:b.kleur}]:[];})};
        }else{
          const params=new URLSearchParams({postcode,huisnummer,url:url||AFVAL_STANDAARD_URL,bakken:bakken.join(",")});
          const r=await fetch("/api/afvalkalender/agenda?"+params,{cache:"no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(60000)])});
          data=r.ok?await r.json():null;
        }
        if(!controller.signal.aborted&&Array.isArray(data?.afspraken)&&!data.error){
          laatst=Date.now();zetAfval({account:eigenaar,config,opgehaald:laatst,afspraken:data.afspraken});
        }
      }catch{}finally{bezig=false;}
    };
    void laad();const timer=window.setInterval(laad,30*60000);
    const zichtbaar=()=>{if(document.visibilityState==="visible")void laad();};
    document.addEventListener("visibilitychange",zichtbaar);
    return()=>{controller.abort();clearInterval(timer);document.removeEventListener("visibilitychange",zichtbaar);};
  },[aan,eigenaar,config]);
  useEffect(()=>{
    if(!aan)return;
    zetKlok(Date.now()); const tik=()=>zetKlok(Date.now());
    const timer=window.setInterval(tik,60000);
    document.addEventListener("visibilitychange",tik);
    return()=>{clearInterval(timer);document.removeEventListener("visibilitychange",tik);};
  },[aan]);
  const afvalActueel=afval&&afval.account===eigenaar&&afval.config===config&&klok-afval.opgehaald<24*3600000?afval.afspraken:null;
  useEffect(()=>{
    if(!aan||!eigenaar){zetHermesBasisSnapshot(undefined,undefined);return;}
    const snapshot=maakHermesSnapshot(dashboardDate(new Date(klok)),inbox.items,brief.events,[],{morgen:brief.tomorrowEvents,
      mail:!inbox.loading&&!inbox.error,agenda:!calendarError,taken:false,afval:afvalActueel,weather});
    zetHermesBasisSnapshot(eigenaar,snapshot);
    let actueel=true;queueMicrotask(()=>{if(actueel)registreerOchtendbriefing(eigenaar,new Date(klok));});
    return()=>{actueel=false;zetHermesBasisSnapshot(undefined,undefined);};
  },[aan,eigenaar,klok,inbox.items,inbox.loading,inbox.error,brief,calendarError,afvalActueel,weather]);

  const openstaand=useRef(new Set<string>());
  const laatstGeprobeerd=useRef(new Map<string,number>());
  const actueel=useRef<{eigenaar?:string;aan:boolean;sleutels:Set<string>}>({aan:false,sleutels:new Set()});
  useEffect(()=>{
    if(!aan||!eigenaar){actueel.current={aan:false,sleutels:new Set()};return;}
    const nu=new Date(klok);
    // Geen betaalherinnering op een mislukte of nog niet geladen inbox.
    const facturen=!inbox.loading&&!inbox.error?betaaltermijnen(inbox.items,nu):[];
    const regels=samHerinneringen(afvalActueel??[],facturen,nu);
    actueel.current={eigenaar,aan:true,sleutels:new Set(regels.map(r=>r.sleutel))};
    const gemeld=leesGemeld(eigenaar);
    const batch=regels.filter(r=>!gemeld.has(r.sleutel)&&!openstaand.current.has(eigenaar+r.sleutel)&&
      klok-(laatstGeprobeerd.current.get(eigenaar+r.sleutel)??0)>=5*60000).slice(0,5);
    if(!batch.length)return;
    const sleutels=batch.map(r=>r.sleutel);
    for(const sleutel of sleutels){openstaand.current.add(eigenaar+sleutel);laatstGeprobeerd.current.set(eigenaar+sleutel,klok);}
    speelSamHerinneringen(batch,()=>actueel.current.aan&&actueel.current.eigenaar===eigenaar&&sleutels.every(s=>actueel.current.sleutels.has(s)),geslaagd=>{
      for(const sleutel of sleutels)openstaand.current.delete(eigenaar+sleutel);
      if(geslaagd)bewaarGemeld(eigenaar,sleutels);
    });
  },[aan,eigenaar,klok,inbox.items,inbox.loading,inbox.error,afvalActueel]);
}
