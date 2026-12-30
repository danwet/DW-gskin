"use client";
import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {Phone,PhoneOff,Mic,MicOff,ChevronDown,Volume2,VolumeX} from "lucide-react";
import {startMobieleSam,type SamGesprek,type SamKoppeling,type MobieleSamFase} from "@/lib/mobiele-sam";
import {startSamWebGesprek,ondersteuntSamLuidspreker,type SamWebGesprek} from "@/lib/work-web-sam-session";
import {maakLijnbeweging,type LijnStatus} from "@/lib/briefing-lijnen";

const isGesprekActief=(fase:MobieleSamFase)=>["connecting","listening","thinking","speaking"].includes(fase);
const TEXT:Record<MobieleSamFase,string>={unlinked:"Verbinding niet beschikbaar",connecting:"Verbinding maken…",listening:"Sam luistert",thinking:"Sam denkt",speaking:"Sam spreekt",ended:"Gesprek beëindigd",error:"Verbinding niet beschikbaar"};
export function MobieleSam({cards=false,owner=""}:{cards?:boolean;owner?:string}){
  const privateDashboard=typeof document!=="undefined"&&document.documentElement.dataset.focusPrivate==="true";
  const [mobile,setMobile]=useState(false),[closing,setClosing]=useState(false),[open,setOpen]=useState(false);
  const [fase,setFase]=useState<MobieleSamFase>("unlinked"),[muted,setMuted]=useState(false),[speaker,setSpeaker]=useState(false),[speakerHint,setSpeakerHint]=useState("");
  const [seconds,setSeconds]=useState(0),[detail,setDetail]=useState("");
  const fab=useRef<HTMLButtonElement>(null),dialog=useRef<HTMLDialogElement>(null),titel=useRef<HTMLHeadingElement>(null),closeTimer=useRef<number|undefined>(undefined);
  const gesprek=useRef<SamGesprek|SamWebGesprek|null>(null),controller=useRef<AbortController|null>(null),startTime=useRef<number|null>(null);
  const svg=useRef<SVGSVGElement>(null),meter=useRef({gemiddeld:-160,piek:-160}),animation=useRef<Awaited<ReturnType<typeof maakLijnbeweging>>|null>(null);
  const faseRef=useRef(fase);faseRef.current=fase;
  const stop=()=>{controller.current?.abort();controller.current=null;gesprek.current?.stop();gesprek.current=null;startTime.current=null;meter.current={gemiddeld:-160,piek:-160};};
  useEffect(()=>{
    const m=window.matchMedia("(max-width: 767px)");const update=()=>setMobile(m.matches);
    update();m.addEventListener("change",update);
    const hide=()=>{stop();if(dialog.current?.open)dialog.current.close()};
    const hidden=()=>{if(document.visibilityState!=="visible")hide();};
    window.addEventListener("pagehide",hide);document.addEventListener("visibilitychange",hidden);
    return()=>{m.removeEventListener("change",update);window.removeEventListener("pagehide",hide);document.removeEventListener("visibilitychange",hidden);clearTimeout(closeTimer.current);stop()};
  },[]);
  const begin=(k?:SamKoppeling)=>{
    stop();faseRef.current="connecting";setFase("connecting");setMuted(false);setSpeaker(false);setSpeakerHint("");setSeconds(0);setDetail("");
    const c=new AbortController();controller.current=c;
    const onFase=(state:MobieleSamFase,message?:string)=>{
      if(c.signal.aborted)return;faseRef.current=state;setFase(state);setDetail(message??"");
      if(["listening","thinking","speaking"].includes(state)&&startTime.current===null)startTime.current=Date.now();
      if(state==="error"||state==="ended")startTime.current=null;
    };const onMeter=(gemiddeld:number,piek:number)=>{meter.current={gemiddeld,piek}};
    gesprek.current=privateDashboard&&k?startMobieleSam(k,c.signal,onFase,onMeter,true):startSamWebGesprek(owner,c.signal,onFase,onMeter);
  };
  const show=()=>{
    const d=dialog.current;if(!d||d.open)return;
    clearTimeout(closeTimer.current);setClosing(false);setSeconds(0);setMuted(false);
    d.showModal();titel.current?.focus({preventScroll:true});setOpen(true);
    if(privateDashboard)begin({adres:location.origin,code:""});else begin();
  };
  const bedienGesprek=()=>{
    if(!dialog.current?.open||closing)return;
    if(isGesprekActief(faseRef.current)){
      stop();faseRef.current="ended";setFase("ended");setDetail("");setMuted(false);setSpeaker(false);setSpeakerHint("");setSeconds(0);
      return;
    }
    // The green Phone is the only explicit retry inside this same modal.
    if(privateDashboard)begin({adres:location.origin,code:""});else begin();
  };
  const dismiss=()=>{
    const d=dialog.current;if(!d?.open||closing)return;
    stop();setClosing(true);
    if(matchMedia("(prefers-reduced-motion: reduce)").matches){d.close();return;}
    closeTimer.current=window.setTimeout(()=>{if(d.open)d.close()},285);
  };
  const finished=()=>{stop();clearTimeout(closeTimer.current);setOpen(false);setClosing(false);fab.current?.focus({preventScroll:true});};
  useEffect(()=>{if(dialog.current?.open){stop();dialog.current.close()}},[owner]);
  useEffect(()=>{if(!mobile){stop();clearTimeout(closeTimer.current);if(dialog.current?.open)dialog.current.close();setOpen(false);setClosing(false)}},[mobile]);
  useEffect(()=>{
    if(!open)return;
    const t=window.setInterval(()=>{if(startTime.current!==null)setSeconds(Math.floor((Date.now()-startTime.current)/1000))},500);
    return()=>clearInterval(t);
  },[open]);
  const active=isGesprekActief(fase);
  useEffect(()=>{
    if(!open||!svg.current)return;
    let done=false;const el=svg.current;
    void maakLijnbeweging(el,()=>meter.current).then(a=>{if(done){a.ruimOp();return;}animation.current=a;
      const s=faseRef.current;a.beweeg(s==="speaking"?"spreekt":s==="connecting"||s==="thinking"?"denkt":s==="listening"?"luistert":"rust","nieuwsgierigheid");
    }).catch(()=>{});
    return()=>{done=true;animation.current?.ruimOp();animation.current=null};
  },[open]);
  useEffect(()=>{const status:LijnStatus=fase==="speaking"?"spreekt":fase==="connecting"||fase==="thinking"?"denkt":fase==="listening"?"luistert":"rust";animation.current?.beweeg(status,"nieuwsgierigheid")},[fase]);
  if(!mobile)return null;
  return createPortal(<>
    <button ref={fab} type="button" className={"mobiele-sam-knop glas-als-menubalk focus-ring"+(cards?" mobiele-sam-knop-kaarten":"")}
      aria-label="Bel Sam" aria-haspopup="dialog" aria-expanded={open} title="Bel Sam" onClick={show}>
      <Phone size={29} strokeWidth={1.7} aria-hidden="true"/>
      <span className="mobiele-sam-knop-naam" aria-hidden="true">Sam</span>
    </button>
    <dialog ref={dialog} className={"mobiele-sam-gesprek"+(cards?" mobiele-sam-gesprek-kaarten":"")} data-closing={closing?"true":undefined}
      aria-labelledby="mobiele-sam-titel" aria-describedby="mobiele-sam-status" onCancel={e=>{e.preventDefault();dismiss()}} onClose={finished}>
      <div className="mobiele-sam-gesprek-inhoud">
        <header className="mobiele-sam-top">
          <div className="mobiele-sam-universum"><span className="mobiele-sam-merk">FOCUS</span><span className="mobiele-sam-top-streep"/><span>STUDIO</span></div>
          <button type="button" className="mobiele-sam-terug glas-als-menubalk focus-ring" aria-label="Terug naar dashboard en ophangen" onClick={dismiss}><ChevronDown size={25} strokeWidth={1.6}/></button>
        </header>
        <div className="mobiele-sam-midden">
          <h1 ref={titel} id="mobiele-sam-titel" tabIndex={-1}>Sam<span>.</span></h1>
          <div className="mobiele-sam-signatuur">
            <img src="/atelier-lijnen-rust.svg" alt="" aria-hidden="true" draggable={false} style={{opacity:active?0:.75}}/>
            <svg ref={svg} viewBox="0 0 900 180" preserveAspectRatio="none" fill="none" aria-hidden="true" style={{opacity:active?1:0}}/>
          </div>
          <p className="mobiele-sam-status" id="mobiele-sam-status" role="status"><span className={"mobiele-sam-statuspunt"+(active?" mobiele-sam-statuspunt-actief":"")}/>{TEXT[fase]}{active&&seconds>0&&<span className="mobiele-sam-duur">{String(Math.floor(seconds/60)).padStart(2,"0")}:{String(seconds%60).padStart(2,"0")}</span>}</p>
          {detail&&<p className="mobiele-sam-uitleg" role="status">{detail}</p>}
          {fase!=="error"&&fase!=="ended"&&<p className="mobiele-sam-uitleg">{fase==="connecting"?"Een verbinding maken met Sam…":active?"Privé verbonden met je eigen Sam.":"Bel Sam om verbinding te maken."}</p>}
        </div>
        <footer className="mobiele-sam-gesprek-bediening">
          <div className="mobiele-sam-actions mobiele-sam-actions-direct">
            <button type="button" className="mobiele-sam-action glas-als-menubalk focus-ring" aria-label={speaker?"Luidsprekerstand uit (voorkeur)":"Luidsprekerstand aan (voorkeur)"} aria-pressed={speaker} disabled={!active||privateDashboard} onClick={()=>{const g=gesprek.current;if(!ondersteuntSamLuidspreker()||!g||!("speaker" in g)){setSpeakerHint("Deze browser laat de geluidsuitvoer over aan iOS. Gebruik het bedieningspaneel.");return;}const next=!speaker;if(g.speaker(next)){setSpeaker(next);setSpeakerHint("Geluidsstand aangevraagd; iOS kiest de fysieke uitvoer.");}else setSpeakerHint("De browser kon de geluidsstand niet wijzigen.");}}>{speaker?<Volume2 size={24} strokeWidth={1.65}/>:<VolumeX size={23} strokeWidth={1.65}/>}</button>
            <button type="button" className={"mobiele-sam-action focus-ring "+(active?"mobiele-sam-ophangen":"mobiele-sam-bellen")} aria-label={active?"Ophangen":"Bellen"} onClick={bedienGesprek}>{active?<PhoneOff size={29} strokeWidth={1.75}/>:<Phone size={29} strokeWidth={1.75}/>}</button>
            <button type="button" className="mobiele-sam-action glas-als-menubalk focus-ring" aria-label={muted?"Microfoon inschakelen":"Microfoon dempen"} aria-pressed={muted} disabled={!active||fase==="connecting"} onClick={()=>{const m=!muted;setMuted(m);gesprek.current?.mute(m)}}>{muted?<MicOff size={23} strokeWidth={1.65}/>:<Mic size={24} strokeWidth={1.65}/>}</button>
          </div>
          <span className="sr-only" role="status">{speakerHint}</span>
          <div className="mobiele-sam-action-labels"><span>Luidspreker</span><span>{active?"Ophangen":"Bellen"}</span><span>Microfoon</span></div>
        </footer>
      </div>
    </dialog>
  </>,document.body);
}
