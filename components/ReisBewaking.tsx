"use client";
import {useEffect,useRef} from "react";
import {useApp} from "./AppProvider";
import {bruikbareLocatie,markeerReisAdvies,MINUUT,oorsprongVeranderd,reisAdvies,relevanteReizen,routeControleNodig,verwerkRouteMeting,onderbreekReisAdvies,vertrekTijd,AANKOMST_BUFFER,type ReisLocatie,type ReisStand} from "@/lib/reis-bewaking";
import {speelSamHerinneringen} from "@/lib/sam-melding";
import {leesWerkrit,reizenMetWerkrit,WERKRIT_EVENT} from "@/lib/werkrit-schema";
import {leesCanoniekWerkrit,pasCanoniekWerkritToe,WERKRIT_CANONICAL_EVENT} from "@/lib/werkrit-sync";
import {haalKaartlaag} from "@/lib/gev/focus-layer-data";
import {valideerWerkroute} from "@/lib/gev/werkroute-kaart";
import {werkrouteVertraging} from "@/lib/gev/werkroute-vertraging";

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
    const standen=new Map<string,ReisStand>(),pogingen=new Map<string,number>(),wachtrij=new Map<string,symbol>();
    // Keep only advice timestamps/booleans for the same appointment across
    // a lock, never the source position or route geometry. Clear on logout.
    type Adviesstatus=Pick<ReisStand,"gemeldVertrek"|"gemeldMinuten"|"vertrekGemeld"|"fileOnderbrokenVertrek"|"vertrekOnderbroken">;
    const Adviezen=new Map<string,Adviesstatus>();
    const adviesStatus=(s:ReisStand):Adviesstatus=>({gemeldVertrek:s.gemeldVertrek,gemeldMinuten:s.gemeldMinuten,vertrekGemeld:s.vertrekGemeld,fileOnderbrokenVertrek:s.fileOnderbrokenVertrek,vertrekOnderbroken:s.vertrekOnderbroken});
    let bezig=false,positie:ReisLocatie|null=null,positieGepoogd=0,positieGeldigTot=0;
    let locked=true,lockVersie=0,statusVersie=0,werkritKlaar=false,werkritVersie=0,tickController:AbortController|null=null;
    const leeft=()=>!controller.signal.aborted&&bron.current.account===eigenaar&&!locked;
    const afspraken=(nu:number)=>{
      if(!leeft())return [];
      const agenda=bron.current.ok&&nu-bron.current.geladen<5*MINUUT?relevanteReizen([...bron.current.agenda,...bron.current.morgen],nu):[];
      return reizenMetWerkrit(agenda,werkritKlaar?leesWerkrit(eigenaar):null,nu);
    };
    const tik=async()=>{
      if(bezig||!leeft())return;
      const nu=Date.now();
      const reizen=afspraken(nu);
      const sleutels=new Set(reizen.map(r=>r.sleutel));
      for(const k of standen.keys())if(!sleutels.has(k))standen.delete(k);
      for(const k of pogingen.keys())if(!sleutels.has(k))pogingen.delete(k);
      for(const k of Adviezen.keys())if(!sleutels.has(k))Adviezen.delete(k);
      if(!reizen.length){positie=null;positieGeldigTot=0;positieGepoogd=0;return;}
      bezig=true;const c=new AbortController();tickController=c;const signaal=AbortSignal.any([controller.signal,c.signal]);
      try{
        const nabij=reizen.some(a=>{const s=standen.get(a.sleutel);return !s||a.start-nu<=(Math.max(45,2*Math.max(s.basis,s.minuten))+10)*MINUUT;});
        const leeftijd=positie? (nabij?3:15)*MINUUT:10*MINUUT;
        // Re-read the current location also when the address/appointment did
        // not change, but never repeatedly without relevant physical events.
        if(!positieGepoogd||nu-positieGepoogd>=leeftijd){
          positieGepoogd=nu;const fix=await leesPositie(signaal);if(!leeft()||signaal.aborted)return;positie=fix;positieGeldigTot=positie?Date.now()+(nabij?3:15)*MINUUT:0;
        }
        if(!leeft()||signaal.aborted||!positie||Date.now()>positieGeldigTot)return;
        const oorsprong=positie;
        const huidige=afspraken(Date.now());
        // One small native query per tick. Follow the actual route of each
        // appointment; oldest eligible estimate first to keep requests bounded.
        const doel=huidige.filter(a=>routeControleNodig(a,standen.get(a.sleutel),oorsprong,Date.now())&&Date.now()-(pogingen.get(a.sleutel)??0)>=3*MINUUT)
          .sort((a,b)=>(standen.get(a.sleutel)?.laatst??0)-(standen.get(b.sleutel)?.laatst??0)||a.start-b.start)[0];
        if(doel){
          pogingen.set(doel.sleutel,Date.now());
          const ongeldig=()=>{const oud=standen.get(doel.sleutel);if(oud)standen.set(doel.sleutel,{...oud,laatst:0,file:undefined});};
          const r=await fetch("/native/route-eta",{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",
            signal:AbortSignal.any([signaal,AbortSignal.timeout(25000)]),body:JSON.stringify({
              // Daan chose Apple Maps explicitly; send only address, approximate
              // origin, requested arrival. No name, calendar ID or other agenda data.
              lat:Math.round(oorsprong.lat*1000)/1000,lon:Math.round(oorsprong.lon*1000)/1000,adres:doel.adres,
              aankomst:Math.max(Date.now(),doel.start-AANKOMST_BUFFER)/1000,
            })}).catch(()=>null);
          if(!leeft()||signaal.aborted)return;
          if(!r?.ok){ongeldig();return;}
          const data=await r.json().catch(()=>null);
          if(!leeft()||signaal.aborted||!afspraken(Date.now()).some(a=>a.sleutel===doel.sleutel))return;
          const lijn=valideerWerkroute(data?.lijn);if(data?.bron!=="Apple Maps"||!lijn){ongeldig();return;}
          const eerste=verwerkRouteMeting(standen.get(doel.sleutel),oorsprong,data,Date.now());if(!eerste){ongeldig();return;}
          // No general NDW alert/poll: only check a confirmed route when its
          // departure is actionable. The existing native NDW cache is shared
          // with the map; no origin, destination or route goes to that feed.
          const snapshot=vertrekTijd(doel,eerste.minuten)-Date.now()<=45*MINUUT?await haalKaartlaag("verkeer",AbortSignal.any([signaal,AbortSignal.timeout(12000)] )).catch(()=>null):null;
          if(!leeft()||signaal.aborted||!afspraken(Date.now()).some(a=>a.sleutel===doel.sleutel))return;
          const file=snapshot?werkrouteVertraging(lijn,eerste.minuten,snapshot):null;
          const stand=verwerkRouteMeting(standen.get(doel.sleutel),oorsprong,data,Date.now(),file);
          if(stand)standen.set(doel.sleutel,{...stand,...Adviezen.get(doel.sleutel)});else ongeldig();
        }
        if(!leeft()||signaal.aborted)return;
        for(const a of afspraken(Date.now())){
          const stand=standen.get(a.sleutel);
          if(!stand||!positie||oorsprongVeranderd(stand.oorsprong,positie)||wachtrij.has(a.sleutel))continue;
          const advies=reisAdvies(a,stand,Date.now());if(!advies)continue;
          const token=Symbol(),versie=lockVersie;wachtrij.set(a.sleutel,token);
          let laatsteStand=stand,laatsteAdvies=advies;
          const refresh=()=>{
            const huidig=afspraken(Date.now()).find(r=>r.sleutel===a.sleutel),meting=standen.get(a.sleutel);
            if(!leeft()||versie!==lockVersie||wachtrij.get(a.sleutel)!==token||!positie||Date.now()>positieGeldigTot||!huidig||!meting||oorsprongVeranderd(meting.oorsprong,positie)||Date.now()-meting.laatst>=12*MINUUT)return [];
            const nieuw=reisAdvies(huidig,meting,Date.now());if(!nieuw)return [];
            laatsteStand=meting;laatsteAdvies=nieuw;
            return [{sleutel:"reis:"+a.sleutel,soort:"reis" as const,naam:huidig.naam,datum:new Date(huidig.start).toLocaleDateString("sv-SE",{timeZone:"Europe/Amsterdam"}),fase:nieuw.fase,tekst:nieuw.tekst,fileVertraging:nieuw.extra>0,...(nieuw.kaartId?{fileKaartId:nieuw.kaartId}:{})}];
          };
          const geldig=()=>refresh().length>0;
          speelSamHerinneringen(refresh(),geldig,(geslaagd,onderbroken)=>{
            if(wachtrij.get(a.sleutel)===token)wachtrij.delete(a.sleutel);
            if(leeft()&&versie===lockVersie&&standen.get(a.sleutel)===laatsteStand){const bijgewerkt=geslaagd?markeerReisAdvies(laatsteStand,laatsteAdvies):onderbroken?onderbreekReisAdvies(laatsteStand,laatsteAdvies):null;if(bijgewerkt){standen.set(a.sleutel,bijgewerkt);Adviezen.set(a.sleutel,adviesStatus(bijgewerkt));}}
          },refresh);
        }
      }catch{/* No source means no travel claim; the next relevant tick retries. */}
      finally{if(tickController===c)tickController=null;bezig=false;if(c.signal.aborted&&leeft())queueMicrotask(()=>void tik());}
    };
    const resetPrivé=()=>{tickController?.abort();standen.clear();pogingen.clear();positie=null;positieGeldigTot=0;positieGepoogd=0;wachtrij.clear();};
    const lock=(next:boolean)=>{if(locked===next)return;locked=next;lockVersie++;if(next)resetPrivé();else void tik();};
    const lockEvent=(e:Event)=>{const v=(e as CustomEvent).detail;if(typeof v?.locked==="boolean"){statusVersie++;lock(v.locked);}};
    window.addEventListener("gskin:screen-lock",lockEvent);
    const rev=statusVersie;void fetch("/native/screen-lock",{cache:"no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(3000)])}).then(r=>r.ok?r.json():null).then(v=>{if(!controller.signal.aborted&&rev===statusVersie&&typeof v?.locked==="boolean")lock(v.locked);}).catch(()=>{});
    const schema=(e:Event)=>{if((e as CustomEvent).detail?.account===eigenaar)void tik();};window.addEventListener(WERKRIT_EVENT,schema);
    // One local read on activation and on an explicit canonical save event,
    // never a periodic sync or an automatic upload of the older local mirror.
    const syncWerkrit=()=>{const rev=++werkritVersie;werkritKlaar=false;void leesCanoniekWerkrit(eigenaar,true,controller.signal).then(stand=>{if(controller.signal.aborted||rev!==werkritVersie)return;pasCanoniekWerkritToe(eigenaar,stand,true);werkritKlaar=true;void tik();}).catch(()=>{});};
    const wijzigWerkrit=()=>{tickController?.abort();syncWerkrit();};window.addEventListener(WERKRIT_CANONICAL_EVENT,wijzigWerkrit);syncWerkrit();
    const timer=window.setInterval(()=>void tik(),MINUUT);
    const zichtbaar=()=>{if(document.visibilityState==="visible")void tik();};
    document.addEventListener("visibilitychange",zichtbaar);
    return()=>{controller.abort();clearInterval(timer);window.removeEventListener("gskin:screen-lock",lockEvent);window.removeEventListener(WERKRIT_EVENT,schema);window.removeEventListener(WERKRIT_CANONICAL_EVENT,wijzigWerkrit);document.removeEventListener("visibilitychange",zichtbaar);resetPrivé();Adviezen.clear();};
  },[aan,eigenaar]);
}
