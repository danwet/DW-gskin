"use client";

import {useEffect,useRef,useState,type ReactNode} from "react";
import {Play,Pause,Square,Volume2,VolumeX,Maximize,ArrowUpRight} from "lucide-react";
import {useApp} from "./AppProvider";
import {kijkdrempel, type Kijkmoment} from "@/lib/youtube-leren";
import {meldLokaalKijkmoment} from "@/lib/youtube-historie";
import {broncacheSleutel,wisBroncache} from "@/lib/broncache";
import {sluitLosVenster,speeltInLosVenster,volgLosVenster,wisAfspelendeVideo,zetAfspelendeVideo,meldVideoStatus,isMacPopout,zetMacPopout,gebruikVideoStatus,bedienLosVenster} from "@/lib/video-status";
import {useYoutubeLive,wisYoutubeLive,zetYoutubeLive} from "@/lib/youtube-live";

const knop="glass-chip focus-ring inline-flex px-4 py-2 text-sm";
type Kanaal={id:string;naam:string};

const tijdLabel=(seconden:number)=>{
  if(!Number.isFinite(seconden) || seconden<0) return "0:00";
  const s=Math.floor(seconden);
  return `${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}`;
};

export function YouTubeAccount(){
  const {account}=useApp();
  const [kanalen,zet]=useState<Kanaal[]|null>(null);
  const [keuze,kies]=useState<string[]>([]);
  const [status,meld]=useState("Abonnementen laden…");
  const [bezig,start]=useState(false);
  const [zoek,filter]=useState("");
  useEffect(()=>{
    const c=new AbortController();
    fetch("/api/youtube",{signal:c.signal,cache:"no-store"}).then(async r=>{
      const data=await r.json();
      if(c.signal.aborted) return;
      zet(data.gekoppeld?data.kanalen:null);
      kies(data.keuze??[]);
      meld(data.error??(data.automatisch?"Media toont automatisch de nieuwste video’s van al je abonnementen. Kies hieronder eventueel een eigen selectie.":""));
    }).catch(()=>{if(!c.signal.aborted) meld("Abonnementen niet beschikbaar.")});
    return ()=>c.abort();
  },[]);
  async function bewaar(ontkoppel:boolean){
    start(true);
    try {
      const r=await fetch("/api/youtube",{method:"PUT",headers:{"Content-Type":"application/json","x-gskin-actie":"youtube"},
        body:JSON.stringify({keuze,ontkoppel})});
      if(!r.ok) {meld((await r.json()).error);return}
      if(ontkoppel){zet(null);kies([])}
      wisBroncache(broncacheSleutel("Media",account?.email));
      wisBroncache(broncacheSleutel("Media",account?.email,"standaard"));
      wisBroncache(broncacheSleutel("Media",account?.email,"focus"));
      meld(ontkoppel?"YouTube losgekoppeld.":"Je keuze is opgeslagen.");
    } catch {meld("Opslaan mislukt.")}
    finally {start(false)}
  }
  return <section className="space-y-4 text-sm">
    <p>Kies welke abonnementen in Media verschijnen. Gskin vraagt alleen leestoegang tot YouTube.</p>
    <a className={knop} href="/api/youtube?connect=1">{kanalen?"Ander kanaal koppelen":"YouTube koppelen"}</a>
    {kanalen && <>
      <input type="search" className="focus-ring block w-full rounded-lg border border-[var(--line)] p-2" placeholder="Zoek abonnement" aria-label="Zoek abonnement" value={zoek} onChange={e=>filter(e.target.value)}/>
      <div className="max-h-[42vh] overflow-auto">
        {!kanalen.length && <p>Dit kanaal heeft geen abonnementen.</p>}
        {kanalen.filter(k=>k.naam.toLowerCase().includes(zoek.toLowerCase())).map(k=>
          <label key={k.id} className="flex items-center gap-3 border-b border-[var(--line)] py-2">
            <input type="checkbox" checked={keuze.includes(k.id)} disabled={bezig || (keuze.length>=200 && !keuze.includes(k.id))}
              onChange={e=>kies(e.target.checked?[...keuze,k.id]:keuze.filter(id=>id!==k.id))}/>{k.naam}
          </label>)}
      </div>
      <div className="flex flex-wrap gap-2"><button disabled={bezig} className={knop} onClick={()=>bewaar(false)}>Opslaan · {keuze.length}/200</button>
        <button disabled={bezig} className={knop} onClick={()=>bewaar(true)}>Ontkoppelen</button></div>
    </>}
    <p role="status">{status}</p>
  </section>;
}

type PiP={requestWindow:(opt:{width:number;height:number})=>Promise<Window>};

// Onthoud hoe ver je in een video zat, zodat je bij terugkomen verdergaat.
const VOORTGANG="gskin2-yt-voortgang";
function leesVoortgang(id:string):number{
  try{const d=JSON.parse(localStorage.getItem(VOORTGANG)||"{}");const s=Number(d[id]);return Number.isFinite(s)&&s>=1?Math.floor(s):0;}catch{return 0;}
}
function schrijfVoortgang(id:string,seconden:number){
  if(!Number.isFinite(seconden)||seconden<1) return;
  try{const d=JSON.parse(localStorage.getItem(VOORTGANG)||"{}");d[id]=Math.floor(seconden);localStorage.setItem(VOORTGANG,JSON.stringify(d));}catch{}
}

export function Video({id,titel,kanaal="",datum,bewaaractie}:{id:string;titel:string;kanaal?:string;datum?:number;bewaaractie?:ReactNode}){
  const speler=useRef<HTMLIFrameElement>(null);
  const {account}=useApp();
  const videoStatus=gebruikVideoStatus();
  const live=useYoutubeLive();
  const email=account?.email;
  const tijd=useRef(0);
  const duurRef=useRef(0);
  // Begin te leren zodra de speler enkele seconden echt afspeelt.
  const kijk=useRef({begonnen:false,gestart:false,volledig:false});
  const gespeeld=useRef(0);                 // ms daadwerkelijk afgespeeld
  const speeltSinds=useRef<number|null>(null); // start van het huidige speelsegment
  const laatstGemeld=useRef({gespeeld:-1,percentage:-1,volledig:false});
  const stopHandmatig=useRef(false);
  const gespeeldNu=()=>gespeeld.current+(speeltSinds.current!=null?Date.now()-speeltSinds.current:0);
  const stoptSegment=()=>{
    if(speeltSinds.current!=null){gespeeld.current+=Date.now()-speeltSinds.current;speeltSinds.current=null;}
  };
  const meldKijk=(volledig:boolean,force=false)=>{
    if(!email) return;
    if(kijk.current.volledig && !volledig) return;
    const nuGespeeld=gespeeldNu();
    if(nuGespeeld<kijkdrempel) return;
    if(volledig && kijk.current.volledig) return;
    const gespeeldSeconden=Math.max(0,Math.round(nuGespeeld/1000));
    const duurSeconden=duurRef.current>0?Math.round(duurRef.current):undefined;
    const percentage=duurSeconden?Math.min(1,gespeeldSeconden/duurSeconden):undefined;
    const laatste=laatstGemeld.current;
    if(!volledig && kijk.current.gestart){
      const nieuweTijd=gespeeldSeconden-laatste.gespeeld>=(force?1:20);
      const nieuwDeel=percentage!=null && (laatste.percentage<0 || percentage-laatste.percentage>=0.08);
      if(!nieuweTijd && !nieuwDeel) return;
    }
    if(volledig) kijk.current.volledig=true;
    kijk.current.gestart=true;
    const moment:Kijkmoment={videoId:id,titel:titel.slice(0,200),kanaal:kanaal.slice(0,100),volledig,
      gespeeld:gespeeldSeconden,duur:duurSeconden,percentage};
    laatstGemeld.current={gespeeld:gespeeldSeconden,percentage:percentage??-1,volledig:volledig||laatste.volledig};
    meldLokaalKijkmoment(email,moment,datum);
    void fetch("/api/youtube/kijkgedrag",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify(moment),keepalive:true}).catch(()=>undefined);
  };
  const [melding,meld]=useState("");
  const [gestart,startVideo]=useState(false);
  const [extern,zetExtern]=useState(false);
  const [startAt,zetStartAt]=useState(0);
  const startAtRef=useRef(0);
  startAtRef.current=startAt;
  // Eigen spelerbediening: speelt, positie, lengte, volume en dempen.
  const [speelt,zetSpeelt]=useState(false);
  const [positie,zetPositie]=useState(0);
  const [duur,zetDuur]=useState(0);
  const [volume,zetVolume]=useState(100);
  const [muted,zetMuted]=useState(false);
  const schuift=useRef(false);
  const spelerDoos=useRef<HTMLDivElement|null>(null);
  const externLive=extern&&live?.id===id?live:null;
  const zichtSpeelt=extern?videoStatus.id===id&&videoStatus.speelt:speelt;
  const zichtDuur=extern?(externLive?.duur??(duurRef.current||duur)):duur;
  const zichtPositie=extern?(schuift.current?positie:(externLive?.positie??positie)):positie;
  const zichtPositieVeilig=Math.max(0,Math.min(zichtPositie,zichtDuur||0));
  const macApp = typeof document !== "undefined" && document.documentElement.hasAttribute("data-gskin-desktop");
  const oorsprong="https://www.youtube-nocookie.com";
  // Geen YouTube-chroom: eigen bediening, dus ook geen titel/logo/overlays.
  const bron=oorsprong+"/embed/"+id+"?playsinline=1&enablejsapi=1&controls=0&modestbranding=1&rel=0&showinfo=0&iv_load_policy=3&disablekb=1&fs=0&origin="+encodeURIComponent(window.location.origin);
  useEffect(()=>{
    function info(e:MessageEvent){
      if(e.origin!==oorsprong || e.source!==speler.current?.contentWindow) return;
      try{
        const bericht=JSON.parse(e.data);
        const info=bericht?.info;
        const t=info?.currentTime;
        if(Number.isFinite(t)){
          tijd.current=Math.floor(t);
          if(!schuift.current) zetPositie(t);
          if(!(startAtRef.current>0 && speeltSinds.current===null && t<startAtRef.current-0.5)){
            zetYoutubeLive({id,titel,kanaal,positie:t,duur:duurRef.current>0?duurRef.current:undefined});
          }
        }
        const d=info?.duration;
        if(Number.isFinite(d) && d>0){
          duurRef.current=d;
          zetDuur(d);
          zetYoutubeLive({id,titel,kanaal,positie:tijd.current,duur:d});
        }
        const v=info?.volume;
        if(Number.isFinite(v)) zetVolume(v);
        if(typeof info?.muted==="boolean") zetMuted(info.muted);
        // Herstart in het midden: YouTube blijft hangen op de spinner wanneer
        // autoplay+start samengaan en autoplay wordt tegengehouden. De player
        // laadt daarom zonder autoplay; zodra hij klaar is, springen we hier
        // naar het fragment en spelen we af.
        if(bericht?.event === "onReady" && startAtRef.current>0 && speeltSinds.current===null){
          const raam=speler.current?.contentWindow;
          raam?.postMessage(JSON.stringify({event:"command",func:"seekTo",args:[startAtRef.current,true]}),oorsprong);
          raam?.postMessage(JSON.stringify({event:"command",func:"playVideo",args:[]}),oorsprong);
        }
        const staat=bericht?.event === "onStateChange" ? info : info?.playerState;
        if(staat===1){
          stopHandmatig.current=false;
          zetAfspelendeVideo(id);
          zetSpeelt(true);
          if(speeltSinds.current==null) speeltSinds.current=Date.now();
          if(email && !kijk.current.begonnen){
            kijk.current.begonnen=true;
            meldLokaalKijkmoment(email,{videoId:id,titel:titel.slice(0,200),kanaal:kanaal.slice(0,100),volledig:false},datum,true);
          }
        } else if(staat===2 || staat===3 || staat===0){
          // Pauze: video blijft actief (play-knop naast Media); einde: weg.
          if(staat===0) wisAfspelendeVideo(id);
          else if(staat===2) meldVideoStatus(id,false);
          zetSpeelt(false);
          const handmatig=stopHandmatig.current;
          if(staat===0) stopHandmatig.current=false;
          if(staat===2 || staat===0) meldKijk(staat===0 && !handmatig,true);
          stoptSegment();
        }
      }catch{}
    }
    window.addEventListener("message",info);
    return ()=>window.removeEventListener("message",info);
  },[]);
  // Controleer ook tijdens het afspelen, zonder op pauze of sluiten te wachten.
  useEffect(()=>{
    const timer=window.setInterval(()=>{ if(speeltSinds.current!=null) meldKijk(false); schrijfVoortgang(id,tijd.current); },3000);
    return ()=>{
      window.clearInterval(timer); meldKijk(false,true); stoptSegment(); schrijfVoortgang(id,tijd.current);
      if (!speeltInLosVenster(id) && !isMacPopout(id)) { wisAfspelendeVideo(id); wisYoutubeLive(id); }
    };
  },[]);
  async function los(automatisch = false){
    if (macApp) {
      try {
        const antwoord = await fetch("/native/youtube-popout?"+new URLSearchParams({
          id, start: String(tijd.current), titel, kanaal,
        }), { method: "POST" });
        if (!antwoord.ok) throw Error();
        meldKijk(false,true);
        zetYoutubeLive({id,titel,kanaal,positie:tijd.current,duur:duurRef.current>0?duurRef.current:undefined});
        stoptSegment();
        zetSpeelt(false);
        startVideo(false);
        zetExtern(true);
        zetMacPopout(id);
        zetAfspelendeVideo(id);
        meld("");
      } catch {
        if (!automatisch) meld("De pop-out kon niet worden geopend.");
      }
      return;
    }
    try {
      // De pop-out leert zelf verder; stop de teller hier zodat de tijd in het
      // pop-outvenster niet dubbel bij deze tegel wordt opgeteld.
      meldKijk(false,true);
      zetYoutubeLive({id,titel,kanaal,positie:tijd.current,duur:duurRef.current>0?duurRef.current:undefined});
      stoptSegment();
      const pip=(window as Window & {documentPictureInPicture?:PiP}).documentPictureInPicture;
      const venster=pip?await pip.requestWindow({width:480,height:270}):window.open("","_blank","popup,width=560,height=315");
      if(!venster) throw Error();
      const doc=venster.document;
      doc.title=titel;
      doc.body.style.cssText="margin:0;background:#000";
      const frame=doc.createElement("iframe");
      frame.title=titel;
      frame.allow="autoplay; encrypted-media; picture-in-picture; fullscreen";
      frame.style.cssText="display:block;width:100vw;height:100vh;border:0";
      frame.src=new URL("/api/youtube/player?"+new URLSearchParams({id,start:String(tijd.current),titel,kanaal,origin:window.location.origin}),window.location.origin).href;
      volgLosVenster(id, venster, frame, moment => {
        if(email) meldLokaalKijkmoment(email,{videoId:id,titel:titel.slice(0,200),kanaal:kanaal.slice(0,100),...moment},datum);
      }, seconden => {
        tijd.current = seconden;
        schrijfVoortgang(id,seconden);
        zetYoutubeLive({id,titel,kanaal,positie:seconden});
      });
      doc.body.append(frame);
      startVideo(false);
      zetExtern(true);
      venster.addEventListener("pagehide",()=>zetExtern(false),{once:true});
    } catch {meld("Sta pop-ups toe of gebruik beeld-in-beeld in de videospeler.")}
  }
  // Bij het wisselen van tabblad (bijv. naar Nieuws) blijft de video spelen
  // in de pop-out, in plaats van te stoppen doordat de tegel unmount.
  const externRef = useRef(extern);
  externRef.current = extern;
  const gestartRef = useRef(gestart);
  gestartRef.current = gestart;
  useEffect(() => {
    const popout = () => {
      // Alleen een daadwerkelijk spelende video popt uit; gepauzeerd is geen
      // reden voor een nieuwe pop-up.
      if (gestart && !externRef.current && speeltSinds.current !== null) void los(true);
    };
    window.addEventListener("gskin2:video-popout", popout);
    return () => window.removeEventListener("gskin2:video-popout", popout);
  });
  // Wanneer de video weer in de zichtbare lijst staat, mag de pop-out dicht en
  // speelt de video verder in de kaart (op de bewaarde voortgang).
  useEffect(() => {
    const terug = (event: Event) => {
      const doel = (event as CustomEvent<{ id: string }>).detail?.id;
      if (doel !== id || !externRef.current) return;
      sluitLosVenster();
      zetStartAt(tijd.current);
      startVideo(true);
      zetExtern(false);
    };
    window.addEventListener("gskin2:video-terug", terug);
    return () => window.removeEventListener("gskin2:video-terug", terug);
  }, [id]);
  // Sluit de gebruiker het losse Mac-videovenster, dan keert de tegel terug
  // op de positie waar de pop-out gebleven is.
  useEffect(() => {
    const terug = () => {
      if (!externRef.current) return;
      const seconden = leesVoortgang(id);
      tijd.current = seconden;
      zetYoutubeLive({id,titel,kanaal,positie:seconden,duur:duurRef.current>0?duurRef.current:undefined});
      zetStartAt(seconden);
      zetSpeelt(false);
      startVideo(false);
      zetExtern(false);
      if (isMacPopout(id)) zetMacPopout(null);
      wisAfspelendeVideo(id);
    };
    window.addEventListener("gskin2:video-popout-terug", terug);
    return () => window.removeEventListener("gskin2:video-popout-terug", terug);
  }, [id]);
  // Eén video tegelijk: start er een andere, dan stopt deze (zonder het
  // fragment of de voortgang kwijt te raken).
  useEffect(() => {
    const stop = (event: Event) => {
      const andere = (event as CustomEvent<{ id: string }>).detail?.id;
      if (andere === id || !gestartRef.current) return;
      meldKijk(false,true);
      stoptSegment();
      startVideo(false);
      wisAfspelendeVideo(id);
    };
    window.addEventListener("gskin2:video-start", stop);
    return () => window.removeEventListener("gskin2:video-start", stop);
  }, [id]);
  // Play/pauze-knop naast het Media-label: toggle de actieve video.
  useEffect(() => {
    const toggle = (event: Event) => {
      const data = (event as CustomEvent<{ id: string; opdracht?: string }>).detail;
      if (data?.id !== id) return;
      if (externRef.current) {
        const opdracht = data.opdracht === "pauseVideo" ? "pauseVideo" : "playVideo";
        void fetch("/native/youtube-popout/bediening", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ opdracht }),
        }).catch(() => undefined);
        return;
      }
      if (!gestartRef.current) return;
      const raam = speler.current?.contentWindow;
      if (!raam) return;
      if (speeltSinds.current !== null) {
        raam.postMessage(JSON.stringify({event:"command",func:"pauseVideo",args:[]}),oorsprong);
      } else {
        raam.postMessage(JSON.stringify({event:"command",func:"playVideo",args:[]}),oorsprong);
      }
    };
    window.addEventListener("gskin2:video-toggle", toggle);
    return () => window.removeEventListener("gskin2:video-toggle", toggle);
  }, [id, oorsprong]);
  const stuur = (func: string, args: unknown[] = []) => {
    speler.current?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args }), oorsprong);
  };
  const begin = () => {
    sluitLosVenster();
    window.dispatchEvent(new CustomEvent("gskin2:video-start",{detail:{id}}));
    const beginSeconden = leesVoortgang(id);
    tijd.current = beginSeconden;
    startAtRef.current = beginSeconden;
    zetStartAt(beginSeconden);
    zetYoutubeLive({id,titel,kanaal,positie:beginSeconden,duur:duurRef.current>0?duurRef.current:undefined});
    startVideo(true);
  };
  const bedienPopout=(opdracht:string,waarde?:number)=>{
    if(macApp){
      void fetch("/native/youtube-popout/bediening",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({opdracht,...(waarde!==undefined?{waarde}:{})})}).catch(()=>undefined);
      return;
    }
    bedienLosVenster(id,opdracht,waarde);
  };
  const hoofdKnop = () => {
    if (extern) { bedienPopout(zichtSpeelt?"pauseVideo":"playVideo"); return; }
    if (!gestartRef.current) { begin(); return; }
    if (speeltSinds.current !== null) stuur("pauseVideo"); else stuur("playVideo");
  };
  const stop = () => {
    if (extern) {
      if (macApp) {
        void fetch("/native/youtube-popout/close",{method:"POST"}).catch(()=>undefined);
      } else {
        sluitLosVenster();
        zetExtern(false);
      }
      return;
    }
    stopHandmatig.current = true; stuur("stopVideo");
  };
  const zetVol = (n: number) => {
    zetVolume(n);
    if (extern) {
      bedienPopout("setVolume",n);
      if (n > 0 && muted) { zetMuted(false); bedienPopout("unMute"); }
      return;
    }
    stuur("setVolume", [n]); if (n > 0 && muted) stuur("unMute");
  };
  const toggleMute = () => {
    const volgende=!muted;
    zetMuted(volgende);
    if (extern) { bedienPopout(volgende?"mute":"unMute"); return; }
    if (volgende) stuur("mute"); else stuur("unMute");
  };
  const volledigScherm = () => {
    if (extern) { bedienPopout("fullscreen"); return; }
    spelerDoos.current?.requestFullscreen?.();
  };
  const popoutKnop = () => {
    if (extern) { bedienPopout("focus"); return; }
    void los();
  };
  return <div className="space-y-2">
    <div ref={spelerDoos} className="gskin2-speler">
      {extern ? (
        <div className="gskin2-speler-popout" role="status">Video wordt afgespeeld in een popout.</div>
      ) : (
        <div className="aspect-video w-full min-h-[200px] overflow-hidden rounded-lg bg-black">
          {!gestart ? (
            <img src={"https://i.ytimg.com/vi/"+id+"/mqdefault.jpg"} alt="" referrerPolicy="no-referrer"
              style={{width:"100%",height:"100%",objectFit:"cover",margin:0,display:"block"}}/>
          ) : (
            <iframe ref={speler} title={titel} src={bron+(startAt>0?"&start="+startAt:"&autoplay=1")} className="pointer-events-none h-full w-full border-0" allowFullScreen
              allow="autoplay; encrypted-media; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin"
              onLoad={()=>{
                const raam=speler.current?.contentWindow;
                raam?.postMessage(JSON.stringify({event:"listening",id:1}),oorsprong);
                raam?.postMessage(JSON.stringify({event:"command",func:"addEventListener",args:["onStateChange"]}),oorsprong);
                raam?.postMessage(JSON.stringify({event:"command",func:"addEventListener",args:["onReady"]}),oorsprong);
                raam?.postMessage(JSON.stringify({event:"command",func:"setVolume",args:[volume]}),oorsprong);
                raam?.postMessage(JSON.stringify({event:"command",func:muted?"mute":"unMute",args:[]}),oorsprong);
                // Vangnet als onReady uitblijft: spring alsnog naar het fragment en
                // speel af, zodat een herstart nooit op de spinner blijft hangen.
                if(startAtRef.current>0) window.setTimeout(()=>{
                  if(speeltSinds.current===null && speler.current){
                    const r=speler.current.contentWindow;
                    r?.postMessage(JSON.stringify({event:"command",func:"seekTo",args:[startAtRef.current,true]}),oorsprong);
                    r?.postMessage(JSON.stringify({event:"command",func:"playVideo",args:[]}),oorsprong);
                  }
                },2200);
              }}/>
          )}
        </div>
      )}
      <div className="gskin2-speler-tijdlijn">
        <input type="range" className="gskin2-speler-seek" min={0} max={zichtDuur||1} step={1}
          value={zichtPositieVeilig} disabled={!zichtDuur} aria-label="Voortgang"
          onPointerDown={()=>{schuift.current=true;}}
          onChange={event=>{
            const n=Number(event.target.value);
            zetPositie(n);
            if (extern) {
              zetYoutubeLive({id,titel,kanaal,positie:n,duur:zichtDuur>0?zichtDuur:undefined});
              bedienPopout("seekTo",n);
            } else {
              stuur("seekTo",[n,true]);
            }
          }}
          onPointerUp={()=>{schuift.current=false;}}
          onPointerCancel={()=>{schuift.current=false;}}/>
        <span className="gskin2-speler-tijd">{tijdLabel(zichtPositieVeilig)} / {tijdLabel(zichtDuur)}</span>
      </div>
      <div className="gskin2-speler-balk">
        <button type="button" className="gskin2-speler-speel" aria-label={zichtSpeelt?"Pauzeren":"Afspelen"} onClick={hoofdKnop}>
          {zichtSpeelt ? <Pause size={18} fill="currentColor" aria-hidden/> : <Play size={18} fill="currentColor" aria-hidden/>}
        </button>
        <button type="button" className="gskin2-speler-knop" aria-label="Stoppen" title="Stoppen" onClick={stop}>
          <Square size={15} fill="currentColor" aria-hidden/>
        </button>
        <button type="button" className="gskin2-speler-knop" aria-label={muted?"Geluid aan":"Dempen"} title={muted?"Geluid aan":"Dempen"} onClick={toggleMute}>
          {muted ? <VolumeX size={16} aria-hidden/> : <Volume2 size={16} aria-hidden/>}
        </button>
        <input type="range" className="gskin2-speler-volume" min={0} max={100} value={muted?0:volume} aria-label="Volume" onChange={event=>zetVol(Number(event.target.value))}/>
        <button type="button" className="gskin2-speler-knop" aria-label="Volledig scherm" title="Volledig scherm" onClick={volledigScherm}>
          <Maximize size={16} aria-hidden/>
        </button>
        <button type="button" className="gskin2-speler-knop" aria-label={extern?"Pop-out naar voren halen":"Pop-out"} title={extern?"Pop-out naar voren halen":"Pop-out"} onClick={popoutKnop}>
          <ArrowUpRight size={16} aria-hidden/>
        </button>
      </div>
    </div>
    {bewaaractie && <div className="flex items-center justify-end gap-2">{bewaaractie}</div>}
    {melding && <p role="status">{melding}</p>}
  </div>;
}
