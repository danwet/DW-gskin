"use client";
import {useEffect,useRef,useState} from "react";
import {useApp} from "./AppProvider";
import {useInbox} from "./AgentInbox";
import {maakHermesSnapshot,leesHermesMomentopname} from "@/lib/sam-hermes";
import {leesSamKarakter,SAM_KARAKTER_GEWIJZIGD} from "@/lib/sam-karakter";
import {leesPhonicConfig,phonicPost,phonicRemotePost,phonicBron,zetPhonicState,leesPhonicState,zetPhonicMeter,PHONIC_CONFIG_EVENT,PHONIC_START_EVENT,PHONIC_STOP_EVENT,type PhonicState} from "@/lib/phonic-live";
import {phonicAfval,leesHvcLokaal} from "@/lib/phonic-afval";
import {weerVoorSam} from "@/lib/weather";
import {isSamLokaleSpraakBezig,zetSamAccount} from "@/lib/sam-stem";

export function usePhonicLive(){
  const {desktop,account,ready,brief,calendarError,weather}=useApp();
  const inbox=useInbox();
  const eigenaar=account?.email??"";
  useEffect(()=>{zetSamAccount(desktop?eigenaar:"");return()=>zetSamAccount("");},[desktop,eigenaar]);
  const actueel=useRef({desktop,eigenaar,ready,brief,calendarError,inbox,weather});
  actueel.current={desktop,eigenaar,ready,brief,calendarError,inbox,weather};
  const [revision,setRevision]=useState(0);
  const [wakeReopen,setWakeReopen]=useState(0);
  const cfgWake=eigenaar?leesPhonicConfig(eigenaar):null;
  const wakeEnabled=!!(cfgWake?.enabled&&cfgWake?.wake),wakeMemory=!!(cfgWake?.enabled&&cfgWake?.memory);
  useEffect(()=>{
    const update=()=>setRevision(v=>v+1);
    const reopen=()=>{update();setWakeReopen(v=>v+1);};
    window.addEventListener(PHONIC_CONFIG_EVENT,update);window.addEventListener(SAM_KARAKTER_GEWIJZIGD,update);window.addEventListener("gskin:phonic-reopen",reopen);
    return()=>{window.removeEventListener(PHONIC_CONFIG_EVENT,update);window.removeEventListener(SAM_KARAKTER_GEWIJZIGD,update);window.removeEventListener("gskin:phonic-reopen",reopen);};
  },[]);
  useEffect(()=>{
    if(!desktop||!eigenaar)return;
    const cfg=leesPhonicConfig(eigenaar);
    const c=new AbortController();
    void phonicRemotePost("config",{account:eigenaar,enabled:cfg.enabled&&cfg.mobile,voice:cfg.voice,karakter:leesSamKarakter(),delen:cfg.delen,memory:cfg.memory,limit_minutes:cfg.limitMinutes,reset_day:cfg.resetDay,tijd:new Date().toLocaleString("nl-NL",{timeZone:"Europe/Amsterdam"})},c.signal).catch(()=>{});
    return()=>{c.abort();};
  },[desktop,eigenaar,revision]);
  useEffect(()=>{
    if(!desktop||!eigenaar)return;
    const c=new AbortController();
    void phonicPost("wake",{account:eigenaar,enabled:wakeEnabled,memory:wakeMemory},c.signal).catch(e=>{
      if(!c.signal.aborted&&wakeEnabled)zetPhonicState({state:"error",active:false,armed:false,message:e.message});
    });return()=>c.abort();
    // Changing only voice/personality must never reconfigure the microphone.
  },[desktop,eigenaar,wakeEnabled,wakeMemory,wakeReopen]);
  useEffect(()=>{
    if(!desktop||!eigenaar)return;
    return()=>{void phonicPost("stop",{account:eigenaar,rearm:false}).catch(()=>{});void phonicRemotePost("config",{account:eigenaar,enabled:false,voice:"sabrina",karakter:"",limit_minutes:400,reset_day:1}).catch(()=>{});};
  },[desktop,eigenaar]);
  useEffect(()=>{
    if(!desktop||!eigenaar)return;
    let starting=false;let meterTimer:number|undefined;let meterRun=0;
    const seen=new Set<string>();
    const stopMeter=()=>{meterRun++;clearTimeout(meterTimer);meterTimer=undefined;zetPhonicMeter(-160,-160);};
    const pollMeter=()=>{
      if(meterTimer!==undefined)return;
      const run=++meterRun;
      const tick=async()=>{
        if(run!==meterRun||leesPhonicState().state!=="speaking")return;
        try{const r=await fetch("/native/phonic/meter",{cache:"no-store",signal:AbortSignal.timeout(1500)});if(r.ok&&run===meterRun){const m=await r.json();zetPhonicMeter(Number(m.gemiddeld),Number(m.piek));}}
        catch{/* lokale meter blijft stil */}
        if(run===meterRun&&leesPhonicState().state==="speaking")meterTimer=window.setTimeout(tick,40);
      };meterTimer=window.setTimeout(tick,0);
    };
    const stop=()=>{const cfg=leesPhonicConfig(eigenaar);void phonicPost("stop",{account:eigenaar,rearm:cfg.enabled&&cfg.wake}).catch(()=>{});};
    const start=async()=>{
      const cfg=leesPhonicConfig(eigenaar);if(!cfg.enabled||starting||leesPhonicState().active)return;
      if(isSamLokaleSpraakBezig()){stop();return;}
      starting=true;seen.clear();
      zetPhonicState({state:"connecting",active:true,armed:cfg.wake});
      try{
        await phonicPost("start",{account:eigenaar,voice:cfg.voice,karakter:leesSamKarakter(),delen:cfg.delen,memory:cfg.memory,limit_minutes:cfg.limitMinutes,reset_day:cfg.resetDay,
          tijd:new Date().toLocaleString("nl-NL",{timeZone:"Europe/Amsterdam"})});
      }catch(e){zetPhonicState({state:"error",active:false,armed:false,message:e instanceof Error?e.message:"Phonic kon niet starten."});}
      finally{starting=false;}
    };
    const native=(event:Event)=>{
      const e=(event as CustomEvent).detail;
      if(!e||!e.type)return;
      if(e.type==="state"){
        if(!["idle","armed","wake","connecting","listening","thinking","speaking","error"].includes(e.state))return;
        zetPhonicState({screenWaiting:leesPhonicState().screenWaiting,state:e.state,active:e.active===true,armed:e.armed===true,message:typeof e.message==="string"?e.message.slice(0,200):"",remote:e.remote===true} as PhonicState);
        if(e.state==="speaking"&&e.remote!==true)pollMeter();else stopMeter();
      }else if(e.type==="screen_wait"){zetPhonicState({...leesPhonicState(),screenWaiting:e.waiting===true});}
      else if(e.type==="wake"){void start();}
      else if(e.type==="ended"){stopMeter();seen.clear();}
      else if(e.type==="tool"){
        const cfg=leesPhonicConfig(eigenaar),a=actueel.current;
        if(!leesPhonicState().active||a.eigenaar!==eigenaar||typeof e.id!=="string")return;
        const dag=new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Amsterdam"});
        // Already loaded data only. No calls to /api, no Hermes inference.
        const existing=leesHermesMomentopname(eigenaar);
        const fallback=maakHermesSnapshot(dag,a.inbox.items,a.brief.events,[],{morgen:a.brief.tomorrowEvents,mail:!a.inbox.loading&&!a.inbox.error,agenda:a.ready&&!a.calendarError,taken:false});
        const weer=weerVoorSam(a.weather);
        const data={...fallback,...existing,weer:weer?[weer]:[],weerBeschikbaar:!!weer,agendaBeschikbaar:a.ready&&!a.calendarError,mailBeschikbaar:!a.inbox.loading&&!a.inbox.error,facturenBeschikbaar:!a.inbox.loading&&!a.inbox.error};
        const k=JSON.stringify([e.parameters?.categorie,e.parameters?.periode]);
        if(e.parameters?.categorie==="afval"){
          // Alleen de accountgebonden bevestigde configuratie; nooit een momentopname van een andere gebruiker.
          void phonicAfval(leesHvcLokaal(eigenaar),e.parameters.periode,cfg.delen).then(output=>{
            if(leesPhonicState().active&&actueel.current.eigenaar===eigenaar&&leesPhonicConfig(eigenaar).delen===cfg.delen)void phonicPost("tool",{account:eigenaar,id:e.id,output}).catch(()=>{});
          });return;
        }
        const output=seen.has(k)?{beschikbaar:false,reden:"Deze categorie en periode zijn al eerder in dit gesprek opgehaald; gebruik dat resultaat."}:phonicBron(data,e.parameters,cfg.delen);
        if(output.beschikbaar)seen.add(k);
        void phonicPost("tool",{account:eigenaar,id:e.id,output}).catch(()=>{});
      }
    };
    const pagehide=()=>{void phonicPost("stop",{account:eigenaar,rearm:false}).catch(()=>{});};
    window.addEventListener("gskin:phonic",native);window.addEventListener(PHONIC_START_EVENT,start);window.addEventListener(PHONIC_STOP_EVENT,stop);window.addEventListener("pagehide",pagehide);
    return()=>{stopMeter();window.removeEventListener("gskin:phonic",native);window.removeEventListener(PHONIC_START_EVENT,start);window.removeEventListener(PHONIC_STOP_EVENT,stop);window.removeEventListener("pagehide",pagehide);};
  },[desktop,eigenaar]);
}
