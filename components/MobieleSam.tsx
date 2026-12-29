"use client";
import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {Phone,PhoneOff,Mic,MicOff,ChevronDown} from "lucide-react";
import {leesSamKoppeling,bewaarSamKoppeling,valideerSamKoppeling,valideerSamAdres,testSamPriveverbinding,startMobieleSam,type SamGesprek,type SamKoppeling,type MobieleSamFase} from "@/lib/mobiele-sam";
import {maakLijnbeweging,type LijnStatus} from "@/lib/briefing-lijnen";

const TEXT:Record<MobieleSamFase,string>={unlinked:"Mac nog niet gekoppeld",connecting:"Verbinding maken…",listening:"Sam luistert",thinking:"Sam denkt",speaking:"Sam spreekt",ended:"Gesprek beëindigd",error:"Verbinding niet beschikbaar"};
export function MobieleSam({cards=false,owner=""}:{cards?:boolean;owner?:string}){
  const privateDashboard=typeof document!=="undefined"&&document.documentElement.dataset.focusPrivate==="true";
  const [mobile,setMobile]=useState(false),[closing,setClosing]=useState(false),[open,setOpen]=useState(false);
  const [fase,setFase]=useState<MobieleSamFase>("unlinked"),[melding,setMelding]=useState(""),[muted,setMuted]=useState(false);
  const [adres,setAdres]=useState(""),[code,setCode]=useState(""),[pairError,setPairError]=useState("");
  const [seconds,setSeconds]=useState(0);
  const [diagnosing,setDiagnosing]=useState(false),[diagnostic,setDiagnostic]=useState("");
  const diagnose=async()=>{if(diagnosing)return;setDiagnosing(true);setDiagnostic("");try{setDiagnostic(await testSamPriveverbinding(adres));}catch{setDiagnostic("De browser kon de test niet uitvoeren.");}finally{setDiagnosing(false)}};
  const privateUrl=valideerSamAdres(adres);
  const [privatePreferred,setPrivatePreferred]=useState(false);
  const preferenceKey="focus-sam-private-preferred:"+owner.trim().toLowerCase();
  const preferPrivate=()=>{setPrivatePreferred(true);try{localStorage.setItem(preferenceKey,"1")}catch{}};
  useEffect(()=>{try{setPrivatePreferred(localStorage.getItem(preferenceKey)==="1")}catch{setPrivatePreferred(false)}},[preferenceKey]);
  const fab=useRef<HTMLButtonElement>(null),dialog=useRef<HTMLDialogElement>(null),closeTimer=useRef<number|undefined>(undefined);
  const gesprek=useRef<SamGesprek|null>(null),controller=useRef<AbortController|null>(null),startTime=useRef<number|null>(null);
  const svg=useRef<SVGSVGElement>(null),meter=useRef({gemiddeld:-160,piek:-160}),animation=useRef<Awaited<ReturnType<typeof maakLijnbeweging>>|null>(null);
  const faseRef=useRef(fase);faseRef.current=fase;
  const stop=()=>{controller.current?.abort();controller.current=null;gesprek.current?.stop();gesprek.current=null;startTime.current=null;meter.current={gemiddeld:-160,piek:-160};};
  useEffect(()=>{
    const m=window.matchMedia("(max-width: 767px)");const update=()=>setMobile(m.matches);
    update();m.addEventListener("change",update);
    const hide=()=>{stop();if(dialog.current?.open)dialog.current.close()};
    window.addEventListener("pagehide",hide);
    return()=>{m.removeEventListener("change",update);window.removeEventListener("pagehide",hide);clearTimeout(closeTimer.current);stop()};
  },[]);
  const begin=(k:SamKoppeling)=>{
    stop();setFase("connecting");setMelding("");setMuted(false);setSeconds(0);setPairError("");
    const c=new AbortController();controller.current=c;
    gesprek.current=startMobieleSam(k,c.signal,(state,details)=>{
      if(c.signal.aborted)return;setFase(state);setMelding(details??"");
      if(["listening","thinking","speaking"].includes(state)&&startTime.current===null)startTime.current=Date.now();
      if(state==="error"||state==="ended")startTime.current=null;
    },(gemiddeld,piek)=>{meter.current={gemiddeld,piek}},privateDashboard);
  };
  const show=()=>{
    const saved=leesSamKoppeling(owner);if(!privateDashboard&&privatePreferred&&saved){location.assign(saved.adres+"/sam/call");return;}
    const d=dialog.current;if(!d||d.open)return;
    clearTimeout(closeTimer.current);setClosing(false);setPairError("");setDiagnostic("");setMelding("");setSeconds(0);setMuted(false);
    d.showModal();setOpen(true);
    const k=privateDashboard?{adres:location.origin,code:""}:leesSamKoppeling(owner);if(k){setAdres(k.adres);begin(k);}else{setFase("unlinked");setAdres("");setCode("");}
  };
  const dismiss=()=>{
    const d=dialog.current;if(!d?.open||closing)return;
    stop();setClosing(true);
    if(matchMedia("(prefers-reduced-motion: reduce)").matches){d.close();return;}
    closeTimer.current=window.setTimeout(()=>{if(d.open)d.close()},285);
  };
  const finished=()=>{stop();clearTimeout(closeTimer.current);setOpen(false);setClosing(false);setCode("");fab.current?.focus({preventScroll:true});};
  useEffect(()=>{if(dialog.current?.open){stop();dialog.current.close()}},[owner]);
  useEffect(()=>{if(!mobile){stop();clearTimeout(closeTimer.current);if(dialog.current?.open)dialog.current.close();setOpen(false);setClosing(false)}},[mobile]);
  useEffect(()=>{
    if(!open)return;
    const t=window.setInterval(()=>{if(startTime.current!==null)setSeconds(Math.floor((Date.now()-startTime.current)/1000))},500);
    return()=>clearInterval(t);
  },[open]);
  let active=["connecting","listening","thinking","speaking"].includes(fase);
  useEffect(()=>{
    if(!open||!svg.current)return;
    let done=false;const el=svg.current;
    void maakLijnbeweging(el,()=>meter.current).then(a=>{if(done){a.ruimOp();return;}animation.current=a;
      const s=faseRef.current;a.beweeg(s==="speaking"?"spreekt":s==="connecting"||s==="thinking"?"denkt":s==="listening"?"gereed":"rust","nieuwsgierigheid");
    }).catch(()=>{});
    return()=>{done=true;animation.current?.ruimOp();animation.current=null};
  },[open]);
  useEffect(()=>{const status:LijnStatus=fase==="speaking"?"spreekt":fase==="connecting"||fase==="thinking"?"denkt":fase==="listening"?"gereed":"rust";animation.current?.beweeg(status,"nieuwsgierigheid")},[fase]);
  const pair=()=>{
    if(!owner){setPairError("Meld je eerst aan bij Focus.");return}
    const k=valideerSamKoppeling(adres,code);
    if(!k){setPairError("Vul het HTTPS-adres van de Mac (.ts.net) en de koppelcode in.");return}
    try{bewaarSamKoppeling(owner,k)}catch{setPairError("Koppeling kan niet lokaal worden bewaard.");return}
    setCode("");begin(k);
  };
  const repair=()=>{stop();setPrivatePreferred(false);try{bewaarSamKoppeling(owner,null);localStorage.removeItem(preferenceKey)}catch{}setFase("unlinked");setMelding("");setCode("");setPairError("");};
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
          <p className="mobiele-sam-eyebrow">JOUW PERSOONLIJKE ASSISTENT</p><h1 id="mobiele-sam-titel">Sam<span>.</span></h1>
          <div className="mobiele-sam-signatuur">
            <img src="/atelier-lijnen-rust.svg" alt="" aria-hidden="true" draggable={false} style={{opacity:active?0:.75}}/>
            <svg ref={svg} viewBox="0 0 900 180" preserveAspectRatio="none" fill="none" aria-hidden="true" style={{opacity:active?1:0}}/>
          </div>
          <p className="mobiele-sam-status" id="mobiele-sam-status" role="status"><span className={"mobiele-sam-statuspunt"+(active?" mobiele-sam-statuspunt-actief":"")}/>{TEXT[fase]}{active&&seconds>0&&<span className="mobiele-sam-duur">{String(Math.floor(seconds/60)).padStart(2,"0")}:{String(seconds%60).padStart(2,"0")}</span>}</p>
          {fase==="unlinked"?<div className="mobiele-sam-pair">
            <p className="mobiele-sam-uitleg">Koppel één keer je privé-Mac. Daarna begint het gesprek zodra je op Sam tikt.</p>
            <label>Privé Mac-adres<input type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://mac….ts.net" value={adres} onChange={e=>setAdres(e.target.value)}/></label>
            <label>Koppelcode<input type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="Vanuit Instellingen op je Mac" value={code} onChange={e=>setCode(e.target.value)}/></label>
            {pairError&&<p role="alert" className="mobiele-sam-pair-error">{pairError}</p>}
            <button type="button" className="mobiele-sam-koppelknop glas-als-menubalk focus-ring" disabled={!adres.trim()||!code.trim()} onClick={pair}>Koppelen &amp; bellen</button>
            <button type="button" className="text-[12px] text-[var(--muted)] focus-ring rounded-lg px-2 py-1" disabled={diagnosing||!adres.trim()} onClick={()=>void diagnose()}>{diagnosing?"Verbinding testen…":"Test privéverbinding"}</button>{diagnostic&&<p role="status" className="text-[12px] text-[var(--muted)]">{diagnostic}</p>}{!privateDashboard&&privateUrl&&<a href={privateUrl+"/sam/call"} onClick={preferPrivate} className="mobiele-sam-koppelknop glas-als-menubalk focus-ring text-center">Bel via privéverbinding</a>}{privateUrl&&diagnostic&&<a href={privateUrl+"/sam/health"} target="_blank" rel="noopener noreferrer" className="text-[12px] text-[var(--muted)] focus-ring rounded-lg px-2 py-1 underline">Open privé-adres in Safari (een 403-melding is ook bereikbaar)</a>}
          </div>:<><p className="mobiele-sam-uitleg">{melding||(fase==="ended"?"Tot de volgende keer.":fase==="connecting"?"Een beveiligd gesprek met je eigen Mac opzetten…": "Privé verbonden met je eigen Sam.")}</p>{fase==="error"&&<div className="flex flex-col gap-2 mt-2"><button type="button" className="mobiele-sam-koppelknop glas-als-menubalk focus-ring" onClick={()=>{const k=privateDashboard?{adres:location.origin,code:""}:leesSamKoppeling(owner);if(k)begin(k);else repair()}}>Opnieuw verbinden</button><button type="button" className="text-[12px] text-[var(--muted)] focus-ring rounded-lg px-2 py-1" onClick={privateDashboard?()=>location.assign("/"):repair}>{privateDashboard?"Terug naar dashboard":"Koppeling wijzigen"}</button><button type="button" className="text-[12px] text-[var(--muted)] focus-ring rounded-lg px-2 py-1" disabled={diagnosing||!adres.trim()} onClick={()=>void diagnose()}>{diagnosing?"Verbinding testen…":"Test privéverbinding"}</button>{diagnostic&&<p role="status" className="text-[12px] text-[var(--muted)]">{diagnostic}</p>}{!privateDashboard&&privateUrl&&<a href={privateUrl+"/sam/call"} onClick={preferPrivate} className="mobiele-sam-koppelknop glas-als-menubalk focus-ring text-center">Bel via privéverbinding</a>}{privateUrl&&diagnostic&&<a href={privateUrl+"/sam/health"} target="_blank" rel="noopener noreferrer" className="text-[12px] text-[var(--muted)] focus-ring rounded-lg px-2 py-1 underline">Open privé-adres in Safari (een 403-melding is ook bereikbaar)</a>}</div>}</>}
        </div>
        <footer className="mobiele-sam-gesprek-bediening">
          <div className="mobiele-sam-actions mobiele-sam-actions-direct">
            <button type="button" className="mobiele-sam-action glas-als-menubalk focus-ring" aria-label={muted?"Microfoon inschakelen":"Microfoon dempen"} aria-pressed={muted} disabled={!active||fase==="connecting"} onClick={()=>{const m=!muted;setMuted(m);gesprek.current?.mute(m)}}>{muted?<MicOff size={23} strokeWidth={1.65}/>:<Mic size={24} strokeWidth={1.65}/>}</button>
            <button type="button" className={"mobiele-sam-action focus-ring "+(active?"mobiele-sam-ophangen":"glas-als-menubalk mobiele-sam-sluiten")} aria-label={active?"Ophangen":"Sluiten"} onClick={dismiss}>{active?<PhoneOff size={29} strokeWidth={1.75}/>:<ChevronDown size={29} strokeWidth={1.75}/>}</button>
            <span aria-hidden="true"/>
          </div>
          <div className="mobiele-sam-action-labels"><span>Microfoon</span><span>{active?"Ophangen":"Sluiten"}</span><span/></div>
        </footer>
      </div>
    </dialog>
  </>,document.body);
}
