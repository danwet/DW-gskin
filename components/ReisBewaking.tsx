"use client";
import {useEffect,useRef} from "react";
import {useApp} from "./AppProvider";
import {bruikbareLocatie,markeerReisAdvies,MINUUT,oorsprongVeranderd,reisAdvies,relevanteReizen,routeControleNodig,verwerkRouteMeting,AANKOMST_BUFFER,type ReisLocatie,type ReisStand} from "@/lib/reis-bewaking";
import {speelSamHerinneringen} from "@/lib/sam-melding";

async function leesPositie(signaal:AbortSignal):Promise<ReisLocatie|null>{
  try {
    const r=await fetch("/native/route-location",{cache:"no-store",signal:AbortSignal.any([signaal,AbortSignal.timeout(19000)])});
    if(!r.ok)return null;
    const c=await r.json();
    // Only an actual, newly measured Core Location fix; never city/IP/home.
    return bruikbareLocatie(c)?c:null;
  }catch{return null;}
}

/** Only an active local Mac account and Hermes, no extra calendar/DB reads. */
export function useReisBewaking(){
  const {desktop,settings,account,ready,brief,calendarError}=useApp();
  const aan=desktop&&settings.hermesAan&&ready&&!!account?.email;
  const eigenaar=account?.email;
  const bron=useRef({account:eigenaar,agenda:brief.events,morgen:brief.tomorrowEvents,ok:!calendarError,geladen:0});
  useEffect(()=>{
    bron.current={account:eigenaar,agenda:brief.events,morgen:brief.tomorrowEvents,ok:!calendarError,geladen:!calendarError?Date.now():0};
  },[eigenaar,brief.events,brief.tomorrowEvents,calendarError]);
  useEffect(()=>{
    if(!aan||!eigenaar)return;
    const controller=new AbortController();
    const standen=new Map<string,ReisStand>(),pogingen=new Map<string,number>(),wachtrij=new Set<string>();
    let bezig=false,positie:ReisLocatie|null=null,positieGepoogd=0,positieGeldigTot=0;
    const leeft=()=>!controller.signal.aborted&&bron.current.account===eigenaar&&bron.current.ok&&Date.now()-bron.current.geladen<5*MINUUT;
    const afspraken=(nu:number)=>leeft()?relevanteReizen([...bron.current.agenda,...bron.current.morgen],nu):[];
    const tik=async()=>{
      if(bezig||controller.signal.aborted)return;
      const nu=Date.now();
      const reizen=afspraken(nu);
      const sleutels=new Set(reizen.map(r=>r.sleutel));
      for(const k of standen.keys())if(!sleutels.has(k))standen.delete(k);
      for(const k of pogingen.keys())if(!sleutels.has(k))pogingen.delete(k);
      if(!reizen.length){positie=null;positieGeldigTot=0;positieGepoogd=0;return;}
      bezig=true;
      try{
        const nabij=reizen.some(a=>{const s=standen.get(a.sleutel);return !s||a.start-nu<=(Math.max(45,2*Math.max(s.basis,s.minuten))+10)*MINUUT;});
        const leeftijd=positie? (nabij?3:15)*MINUUT:10*MINUUT;
        // Re-read the current location also when the address/appointment did
        // not change, but never repeatedly without relevant physical events.
        if(!positieGepoogd||nu-positieGepoogd>=leeftijd){
          positieGepoogd=nu;positie=await leesPositie(controller.signal);positieGeldigTot=positie?Date.now()+(nabij?3:15)*MINUUT:0;
        }
        if(!leeft()||!positie||Date.now()>positieGeldigTot)return;
        const oorsprong=positie;
        const huidige=afspraken(Date.now());
        // One small native query per tick. Follow the actual route of each
        // appointment; oldest eligible estimate first to keep requests bounded.
        const doel=huidige.filter(a=>routeControleNodig(a,standen.get(a.sleutel),oorsprong,Date.now())&&Date.now()-(pogingen.get(a.sleutel)??0)>=3*MINUUT)
          .sort((a,b)=>(standen.get(a.sleutel)?.laatst??0)-(standen.get(b.sleutel)?.laatst??0)||a.start-b.start)[0];
        if(doel){
          pogingen.set(doel.sleutel,Date.now());
          const r=await fetch("/native/route-eta",{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",
            signal:AbortSignal.any([controller.signal,AbortSignal.timeout(19000)]),body:JSON.stringify({
              // Daan chose Apple Maps explicitly; send only address, approximate
              // origin, requested arrival. No name, calendar ID or other agenda data.
              lat:Math.round(oorsprong.lat*1000)/1000,lon:Math.round(oorsprong.lon*1000)/1000,adres:doel.adres,
              aankomst:Math.max(Date.now(),doel.start-AANKOMST_BUFFER)/1000,
            })});
          if(!r.ok||!leeft())return;
          const data=await r.json();
          if(!leeft()||!afspraken(Date.now()).some(a=>a.sleutel===doel.sleutel)||data.bron!=="Apple Maps")return;
          const stand=verwerkRouteMeting(standen.get(doel.sleutel),oorsprong,data,Date.now());
          if(stand)standen.set(doel.sleutel,stand);
        }
        if(!leeft())return;
        for(const a of afspraken(Date.now())){
          const stand=standen.get(a.sleutel);
          if(!stand||!positie||oorsprongVeranderd(stand.oorsprong,positie)||wachtrij.has(a.sleutel))continue;
          const advies=reisAdvies(a,stand,Date.now());if(!advies)continue;
          wachtrij.add(a.sleutel);
          let laatsteStand=stand,laatsteAdvies=advies;
          const refresh=()=>{
            const huidig=afspraken(Date.now()).find(r=>r.sleutel===a.sleutel),meting=standen.get(a.sleutel);
            if(!leeft()||!positie||Date.now()>positieGeldigTot||!huidig||!meting||oorsprongVeranderd(meting.oorsprong,positie)||Date.now()-meting.laatst>=12*MINUUT)return [];
            const nieuw=reisAdvies(huidig,meting,Date.now());if(!nieuw)return [];
            laatsteStand=meting;laatsteAdvies=nieuw;
            return [{sleutel:"reis:"+a.sleutel,soort:"reis" as const,naam:huidig.naam,datum:new Date(huidig.start).toLocaleDateString("sv-SE",{timeZone:"Europe/Amsterdam"}),fase:nieuw.fase,tekst:nieuw.tekst}];
          };
          const geldig=()=>refresh().length>0;
          speelSamHerinneringen(refresh(),geldig,geslaagd=>{
            wachtrij.delete(a.sleutel);
            if(geslaagd&&leeft()&&standen.get(a.sleutel)===laatsteStand)standen.set(a.sleutel,markeerReisAdvies(laatsteStand,laatsteAdvies));
          },refresh);
        }
      }catch{/* No source means no travel claim; the next relevant tick retries. */}
      finally{bezig=false;}
    };
    void tik();
    const timer=window.setInterval(()=>void tik(),MINUUT);
    const zichtbaar=()=>{if(document.visibilityState==="visible")void tik();};
    document.addEventListener("visibilitychange",zichtbaar);
    return()=>{controller.abort();clearInterval(timer);document.removeEventListener("visibilitychange",zichtbaar);standen.clear();pogingen.clear();positie=null;wachtrij.clear();};
  },[aan,eigenaar]);
}
