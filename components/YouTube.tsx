"use client";

import {useEffect,useRef,useState,type ReactNode} from "react";
import {Play,Pause,Square,Volume2,VolumeX,Maximize,ArrowUpRight,ThumbsUp,ThumbsDown} from "lucide-react";
import {useApp} from "./AppProvider";
import {kijkdrempel, type Kijkmoment} from "@/lib/youtube-leren";
import {meldLokaalKijkmoment} from "@/lib/youtube-historie";
import {broncacheSleutel,wisBroncache} from "@/lib/broncache";
import {sluitLosVenster,speeltInLosVenster,volgLosVenster,wisAfspelendeVideo,zetAfspelendeVideo,meldVideoStatus,isMacPopout,zetMacPopout,isMacExtern,zetMacExtern,wisMacExtern,gebruikVideoStatus,bedienLosVenster,verbergMacInstellingenSpeler,leesMacInstellingenSpeler,neemMacInstellingenSpeler} from "@/lib/video-status";
import {useYoutubeLive,wisYoutubeLive,zetYoutubeLive} from "@/lib/youtube-live";
import {leesYoutubeStem,bewaarYoutubeStem} from "@/lib/youtube-stemmen";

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

type PiP={requestWindow:(opt:{width:number;height:number;disallowReturnToOpener?:boolean})=>Promise<Window>};

// Onthoud hoe ver je in een video zat, zodat je bij terugkomen verdergaat.
const VOORTGANG="gskin2-yt-voortgang";
let positieVolgorde=0;
function leesVoortgang(id:string):number{
  try{const d=JSON.parse(localStorage.getItem(VOORTGANG)||"{}");const s=Number(d[id]);return Number.isFinite(s)&&s>=1?Math.floor(s):0;}catch{return 0;}
}
function schrijfVoortgang(id:string,seconden:number){
  if(!Number.isFinite(seconden)||seconden<1) return;
  try{const d=JSON.parse(localStorage.getItem(VOORTGANG)||"{}");d[id]=Math.floor(seconden);localStorage.setItem(VOORTGANG,JSON.stringify(d));}catch{}
}
function wisVoortgang(id:string){
  try{const d=JSON.parse(localStorage.getItem(VOORTGANG)||"{}");if(id in d){delete d[id];localStorage.setItem(VOORTGANG,JSON.stringify(d));}}catch{}
}
// Bewaar altijd de echte positie. Alleen bij een echt afgeronde video wordt
// de voortgang gewist; zo blijft een video die vlak voor het einde stopt
// gewoon op die plek staan na een herstart.
function startPositie(id:string):number{
  return leesVoortgang(id);
}

export function Video({id,titel,kanaal="",kanaalId="",datum,duur:duurVooraf,bewaaractie,autoplay=false,kaartOpen=true,volledigBekeken=false}:{id:string;titel:string;kanaal?:string;kanaalId?:string;datum?:number;duur?:number;bewaaractie?:ReactNode;autoplay?:boolean;kaartOpen?:boolean;volledigBekeken?:boolean}){
  const speler=useRef<HTMLIFrameElement>(null);
  const {account}=useApp();
  const videoStatus=gebruikVideoStatus();
  const live=useYoutubeLive();
  const email=account?.email;
  const kanaalIdSchoon=/^UC[\w-]{22}$/.test(kanaalId)?kanaalId:undefined;
  const beginDuur=Number.isFinite(duurVooraf)&&(duurVooraf??0)>0?Math.round(duurVooraf!):0;
  const tijd=useRef(typeof window!=="undefined"?startPositie(id):0);
  const tijdFloat=useRef(tijd.current);
  const duurRef=useRef(beginDuur);
  // Begin te leren zodra de speler enkele seconden echt afspeelt.
  const kijk=useRef({begonnen:false,gestart:false,volledig:false});
  const gespeeld=useRef(0);                 // ms daadwerkelijk afgespeeld
  const speeltSinds=useRef<number|null>(null); // start van het huidige speelsegment
  const laatstGemeld=useRef({gespeeld:-1,percentage:-1,volledig:false});
  const stopHandmatig=useRef(false);
  const eindGemeld=useRef(false);
  const laatsteBeweging=useRef(Date.now());
  const gespeeldNu=()=>gespeeld.current+(speeltSinds.current!=null?Date.now()-speeltSinds.current:0);
  const stoptSegment=()=>{
    if(speeltSinds.current!=null){gespeeld.current+=Date.now()-speeltSinds.current;speeltSinds.current=null;}
  };
  const meldKijk=(volledig:boolean,force=false)=>{
    if(!email) return;
    if(kijk.current.volledig && !volledig) return;
    const nuGespeeld=gespeeldNu();
    if(nuGespeeld<kijkdrempel && !volledig) return;
    if(volledig && kijk.current.volledig) return;
    const gespeeldSeconden=Math.max(0,Math.round(nuGespeeld/1000));
    const duurSeconden=duurRef.current>0?Math.round(duurRef.current):undefined;
    const percentage=volledig?1:(duurSeconden?Math.min(1,gespeeldSeconden/duurSeconden):undefined);
    const laatste=laatstGemeld.current;
    if(!volledig && kijk.current.gestart){
      const nieuweTijd=gespeeldSeconden-laatste.gespeeld>=(force?1:20);
      const nieuwDeel=percentage!=null && (laatste.percentage<0 || percentage-laatste.percentage>=0.08);
      if(!nieuweTijd && !nieuwDeel) return;
    }
    if(volledig) kijk.current.volledig=true;
    kijk.current.gestart=true;
    const moment:Kijkmoment={videoId:id,titel:titel.slice(0,200),kanaal:kanaal.slice(0,100),kanaalId:kanaalIdSchoon,volledig,
      gespeeld:gespeeldSeconden,duur:duurSeconden,percentage};
    laatstGemeld.current={gespeeld:gespeeldSeconden,percentage:percentage??-1,volledig:volledig||laatste.volledig};
    meldLokaalKijkmoment(email,moment,datum);
    void fetch("/api/youtube/kijkgedrag",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify(moment),keepalive:true}).catch(()=>undefined);
  };
  const [melding,meld]=useState("");
  const [gestart,startVideo]=useState(()=>typeof document!=="undefined" && document.documentElement.hasAttribute("data-gskin-desktop") && isMacPopout(id) && (isMacExtern(id) || videoStatus.id===id));
  const [extern,zetExtern]=useState(()=>typeof document!=="undefined" && document.documentElement.hasAttribute("data-gskin-desktop") && isMacExtern(id));
  const [startAt,zetStartAt]=useState(0);
  const startAtRef=useRef(0);
  startAtRef.current=startAt;
  // Eigen spelerbediening: speelt, positie, lengte, volume en dempen.
  const [speelt,zetSpeelt]=useState(false);
  const [positie,zetPositie]=useState(()=>volledigBekeken&&beginDuur>0?beginDuur:tijd.current);
  const [duur,zetDuur]=useState(beginDuur);
  useEffect(()=>{
    const lengte=Number.isFinite(duurVooraf)&&(duurVooraf??0)>0?Math.round(duurVooraf!):0;
    if(lengte>0 && duurRef.current<=0){duurRef.current=lengte;zetDuur(lengte);}
  },[duurVooraf]);
  useEffect(()=>{
    if(!volledigBekeken || gestart || extern) return;
    const totaal=duurRef.current>0?duurRef.current:duur;
    if(totaal>0) zetPositie(totaal);
  },[volledigBekeken,duur,gestart,extern]);

  const [volume,zetVolume]=useState(100);
  const [muted,zetMuted]=useState(()=>email?leesMacInstellingenSpeler(email,id)?.muted??false:false);
  const [stem,zetStem]=useState<"like"|"dislike"|null>(null);
  useEffect(()=>{ zetStem(leesYoutubeStem(email,id)); },[id,email]);
  const kiesStem=(nieuw:"like"|"dislike")=>{
    const volgende=stem===nieuw?null:nieuw;
    zetStem(volgende);
    bewaarYoutubeStem(email,id,volgende,titel,kanaal,kanaalIdSchoon??"");
  };
  const volumeRef=useRef(volume); volumeRef.current=volume;
  const mutedRef=useRef(muted); mutedRef.current=muted;
  const schuift=useRef(false);
  const spelerDoos=useRef<HTMLDivElement|null>(null);
  const beeldDoos=useRef<HTMLDivElement|null>(null);
  const macApp = typeof document !== "undefined" && document.documentElement.hasAttribute("data-gskin-desktop");
  const nativeActief = macApp && (gestart || extern);
  const externLive=!macApp&&extern&&live?.id===id?live:null;
  const nativeLive=nativeActief&&live?.id===id?live:null;
  const zichtSpeelt=macApp
    ? (nativeActief && videoStatus.id===id && videoStatus.speelt)
    : (extern ? videoStatus.id===id&&videoStatus.speelt : speelt);
  const zichtDuur=macApp
    ? (nativeActief ? (nativeLive?.duur??(duurRef.current||duur)) : duur)
    : (extern ? (externLive?.duur??(duurRef.current||duur)) : duur);
  const zichtPositie=macApp
    ? (nativeActief ? (schuift.current?positie:(nativeLive?.positie??positie)) : positie)
    : (extern ? (schuift.current?positie:(externLive?.positie??positie)) : positie);
  const zichtPositieVeilig=zichtDuur>0
    ? Math.max(0,Math.min(zichtPositie,zichtDuur))
    : Math.max(0,zichtPositie);
  const oorsprong="https://www.youtube.com";
  // Geen YouTube-chroom: eigen bediening, dus ook geen titel/logo/overlays.
  const bron=oorsprong+"/embed/"+id+"?playsinline=1&enablejsapi=1&controls=0&modestbranding=1&rel=0&showinfo=0&iv_load_policy=3&disablekb=1&fs=0&origin="+encodeURIComponent(window.location.origin);
  const apiGezien=useRef(false);
  const verbindTimer=useRef<number|null>(null);
  const stopVerbinden=()=>{
    if(verbindTimer.current!==null){window.clearInterval(verbindTimer.current);verbindTimer.current=null;}
  };
  const verbindSpeler=()=>{
    const raam=speler.current?.contentWindow;
    if(!raam) return;
    raam.postMessage(JSON.stringify({event:"listening",id:1}),oorsprong);
    raam.postMessage(JSON.stringify({event:"command",func:"addEventListener",args:["onStateChange"]}),oorsprong);
    raam.postMessage(JSON.stringify({event:"command",func:"addEventListener",args:["onReady"]}),oorsprong);
    raam.postMessage(JSON.stringify({event:"command",func:"setVolume",args:[volumeRef.current]}),oorsprong);
    raam.postMessage(JSON.stringify({event:"command",func:mutedRef.current?"mute":"unMute",args:[]}),oorsprong);
  };
  // Koud geladen iframe (na app-herstart) kan de eerste handdruk missen;
  // blijf verbinden en naar het bewaarde fragment springen tot de speler antwoordt.
  const startVerbinden=()=>{
    stopVerbinden();
    apiGezien.current=false;
    const begonnen=Date.now();
    const probeer=()=>{
      if(apiGezien.current || speeltSinds.current!==null || !speler.current){ stopVerbinden(); return; }
      if(Date.now()-begonnen>15000){ stopVerbinden(); return; }
      verbindSpeler();
      const raam=speler.current?.contentWindow;
      if(startAtRef.current>0){
        raam?.postMessage(JSON.stringify({event:"command",func:"seekTo",args:[startAtRef.current,true]}),oorsprong);
      }
      raam?.postMessage(JSON.stringify({event:"command",func:"playVideo",args:[]}),oorsprong);
    };
    probeer();
    verbindTimer.current=window.setInterval(probeer,700);
  };
  useEffect(()=>{
    function info(e:MessageEvent){
      if(e.origin!==oorsprong || e.source!==speler.current?.contentWindow) return;
      try{
        const bericht=JSON.parse(e.data);
        const eersteBericht=!apiGezien.current;
        if(eersteBericht){ apiGezien.current=true; stopVerbinden(); }
        const info=bericht?.info;
        const t=info?.currentTime;
        if(Number.isFinite(t)){
          if(Math.abs(t-tijdFloat.current)>0.01) laatsteBeweging.current=Date.now();
          tijd.current=Math.floor(t);
          tijdFloat.current=t;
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
        if(bericht?.event === "onReady" && speeltSinds.current===null){
          const raam=speler.current?.contentWindow;
          if(startAtRef.current>0){
            raam?.postMessage(JSON.stringify({event:"command",func:"seekTo",args:[startAtRef.current,true]}),oorsprong);
          }
          raam?.postMessage(JSON.stringify({event:"command",func:"playVideo",args:[]}),oorsprong);
        }
        const staat=bericht?.event === "onStateChange" ? info : info?.playerState;
        if(eersteBericht && bericht?.event !== "onReady" && staat !== 1 && startAtRef.current>0 && speeltSinds.current===null){
          window.setTimeout(()=>{
            if(startAtRef.current<=0 || speeltSinds.current!==null || !speler.current) return;
            const raam=speler.current.contentWindow;
            raam?.postMessage(JSON.stringify({event:"command",func:"seekTo",args:[startAtRef.current,true]}),oorsprong);
            raam?.postMessage(JSON.stringify({event:"command",func:"playVideo",args:[]}),oorsprong);
          },350);
        }
        if(staat===1){
          stopVerbinden();
          stopHandmatig.current=false;
          eindGemeld.current=false;
          zetAfspelendeVideo(id);
          zetSpeelt(true);
          if(speeltSinds.current==null) speeltSinds.current=Date.now();
          if(email && !kijk.current.begonnen){
            kijk.current.begonnen=true;
            meldLokaalKijkmoment(email,{videoId:id,titel:titel.slice(0,200),kanaal:kanaal.slice(0,100),kanaalId:kanaalIdSchoon,volledig:false},datum,true);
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
          if(staat===0){
            const afgerond=!handmatig;
            const totaal=duurRef.current>0?duurRef.current:duur;
            // Uitgekeken: de volgende keer weer vooraan beginnen, maar toon
            // in de kaart het einde (slider en teller op de totale duur).
            tijd.current=0;
            tijdFloat.current=0;
            zetPositie(afgerond&&totaal>0?totaal:0);
            if(afgerond&&totaal>0) zetYoutubeLive({id,titel,kanaal,positie:totaal,duur:totaal});
            wisVoortgang(id);
            if(afgerond&&!eindGemeld.current){
              eindGemeld.current=true;
              window.dispatchEvent(new CustomEvent("gskin2:video-einde",{detail:{id}}));
            }
          }
        }
      }catch{}
    }
    window.addEventListener("message",info);
    return ()=>window.removeEventListener("message",info);
  },[]);
  // Controleer ook tijdens het afspelen, zonder op pauze of sluiten te wachten.
  useEffect(()=>{
    const timer=window.setInterval(()=>{
    if(!macApp && speeltSinds.current!=null && !eindGemeld.current && !kijk.current.volledig){
      meldKijk(false);
      const totaal=duurRef.current;
      // Alleen afronden als de speler echt op het einde blijft hangen; niet
      // tijdens de laatste seconde van een normaal lopende video.
      if(totaal>0 && tijdFloat.current>=totaal-0.35 && Date.now()-laatsteBeweging.current>=2000){
        eindGemeld.current=true;
        tijd.current=Math.floor(totaal);
        tijdFloat.current=totaal;
        zetPositie(totaal);
        zetYoutubeLive({id,titel,kanaal,positie:totaal,duur:totaal});
        zetSpeelt(false);
        wisAfspelendeVideo(id);
        wisVoortgang(id);
        meldKijk(true,true);
        stoptSegment();
        window.dispatchEvent(new CustomEvent("gskin2:video-einde",{detail:{id}}));
      }
    }
    if(!macApp && !eindGemeld.current) schrijfVoortgang(id,tijd.current);
  },3000);
    return ()=>{
      window.clearInterval(timer); stopVerbinden(); if(!macApp && !eindGemeld.current){ meldKijk(false,true); stoptSegment(); } if(!macApp && !eindGemeld.current) schrijfVoortgang(id,tijd.current);
      // Verdwijnt de kaart doordat je de pagina verlaat (zonder de pop-out-
      // overgang), sluit dan het ingebedde native venster. Anders blijft de
      // video zonder bediening boven de nieuwe pagina hangen.
      if (macApp && isMacPopout(id) && !isMacExtern(id) && !speeltInLosVenster(id)) {
        // Settings replace the dashboard subtree. Keep this exact native
        // WebView/stream alive, only order its overlay out of view. A later
        // visible card sends a higher sequence and reveals the same player.
        if(email&&verbergMacInstellingenSpeler(id,email,mutedRef.current,window.location.pathname,++positieVolgorde))return;
        void fetch("/native/youtube-popout/close",{method:"POST"}).catch(()=>undefined);
        zetMacPopout(null);
        wisAfspelendeVideo(id);
        wisYoutubeLive(id);
      } else if (!speeltInLosVenster(id) && !isMacPopout(id)) { wisAfspelendeVideo(id); wisYoutubeLive(id); }
    };
  },[]);
  useEffect(()=>{
    if(!macApp || !nativeActief || !nativeLive) return;
    if(Number.isFinite(nativeLive.positie)) tijd.current=Math.floor(nativeLive.positie);
    if(Number.isFinite(nativeLive.duur) && (nativeLive.duur??0)>0){ duurRef.current=nativeLive.duur!; zetDuur(nativeLive.duur!); }
  },[macApp,nativeActief,nativeLive?.id,nativeLive?.positie,nativeLive?.duur]);
  async function los(automatisch = false){
    if (macApp) {
      if (gestartRef.current || externRef.current) {
        // Alvast als popout markeren: de kaart kan tijdens het wachten
        // ontmounten (lijstwissel) en moet bij terugkomst het grijze vlak tonen.
        zetMacExtern(id);
        try {
          const antwoord = await fetch("/native/youtube-speler/modus", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ modus: "popout" }),
          });
          if (!antwoord.ok) throw Error();
          zetYoutubeLive({id,titel,kanaal,positie:tijd.current,duur:duurRef.current>0?duurRef.current:undefined});
          zetExtern(true);
          zetMacPopout(id);
          zetMacExtern(id);
          zetAfspelendeVideo(id);
        } catch {
          wisMacExtern(id);
          if (!automatisch) meld("De pop-out kon niet worden geopend.");
        }
        return;
      }
      const beginSeconden = Math.max(startPositie(id), Number.isFinite(tijd.current) ? Math.floor(tijd.current) : 0);
      tijd.current = beginSeconden;
      startAtRef.current = beginSeconden;
      zetStartAt(beginSeconden);
      zetYoutubeLive({id,titel,kanaal,positie:beginSeconden,duur:duurRef.current>0?duurRef.current:undefined});
      startVideo(true);
      zetExtern(true);
      zetMacPopout(id);
      zetMacExtern(id);
      zetAfspelendeVideo(id);
      try {
        const antwoord = await fetch("/native/youtube-speler/start", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, start: String(beginSeconden), titel, kanaal, kanaalId: kanaalIdSchoon ?? "", ingebed: false }),
        });
        if (!antwoord.ok) throw Error();
        meld("");
      } catch {
        startVideo(false);
        zetExtern(false);
        if (isMacPopout(id)) zetMacPopout(null);
        wisMacExtern(id);
        wisAfspelendeVideo(id);
        if (!automatisch) meld("De pop-out kon niet worden geopend.");
      }
      return;
    }
    try {
      const windows = /Windows/i.test(navigator.userAgent);
      const pip=(window as Window & {documentPictureInPicture?:PiP}).documentPictureInPicture;
      // Op Windows uitsluitend het browser-eigen PiP-venster. Een gewone
      // popup heeft altijd een door de browser beheerde titelbalk.
      if (windows && !pip?.requestWindow) {
        if (!automatisch) meld("Beeld-in-beeld is niet beschikbaar in deze browser. Gebruik Chrome of Edge.");
        return;
      }
      const venster=pip?await pip.requestWindow({width:480,height:270,...(windows?{disallowReturnToOpener:true}:{})}):window.open("","_blank","popup,width=560,height=315");
      if(!venster) throw Error();
      // Pas na het openen de kijkteller overdragen. Bij een geweigerde
      // PiP-aanvraag blijft de bestaande speler gewoon in de kaart spelen.
      meldKijk(false,true);
      zetYoutubeLive({id,titel,kanaal,positie:tijd.current,duur:duurRef.current>0?duurRef.current:undefined});
      stoptSegment();
      const doc=venster.document;
      doc.title=windows?"":titel;
      doc.body.style.cssText="margin:0;background:#000";
      const frame=doc.createElement("iframe");
      frame.title=titel;
      frame.allow="autoplay; encrypted-media; picture-in-picture; fullscreen";
      frame.style.cssText="display:block;width:100vw;height:100vh;border:0";
      frame.src=new URL("/api/youtube/player?"+new URLSearchParams({id,start:String(tijd.current),titel,kanaal,...(kanaalIdSchoon?{kanaalId:kanaalIdSchoon}:{}),origin:window.location.origin}),window.location.origin).href;
      volgLosVenster(id, venster, frame, moment => {
        if(email) meldLokaalKijkmoment(email,{videoId:id,titel:titel.slice(0,200),kanaal:kanaal.slice(0,100),...moment,kanaalId:kanaalIdSchoon},datum);
      }, seconden => {
        tijd.current = seconden;
        schrijfVoortgang(id,seconden);
        zetPositie(seconden);
        zetYoutubeLive({id,titel,kanaal,positie:seconden});
      });
      doc.body.append(frame);
      startVideo(false);
      zetExtern(true);
      venster.addEventListener("pagehide",()=>zetExtern(false),{once:true});
    } catch {if (!automatisch) meld(/Windows/i.test(navigator.userAgent) ? "Beeld-in-beeld kon niet worden geopend. Controleer of je browser dit toestaat." : "Sta pop-ups toe of gebruik beeld-in-beeld in de videospeler.")}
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
      const speeltNu = macApp ? (videoStatus.id === id && videoStatus.speelt) : speeltSinds.current !== null;
      if (gestart && !externRef.current && speeltNu) void los(true);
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
      if (!externRef.current && !(macApp && gestartRef.current)) return;
      const seconden = Math.max(startPositie(id), Math.floor(tijd.current) || 0);
      tijd.current = seconden;
      zetYoutubeLive({id,titel,kanaal,positie:seconden,duur:duurRef.current>0?duurRef.current:undefined});
      zetStartAt(seconden);
      zetSpeelt(false);
      startVideo(false);
      zetExtern(false);
      if (isMacPopout(id)) zetMacPopout(null);
      wisMacExtern(id);
      wisAfspelendeVideo(id);
    };
    window.addEventListener("gskin2:video-popout-terug", terug);
    return () => window.removeEventListener("gskin2:video-popout-terug", terug);
  }, [id]);
  // Sluit de gebruiker het popoutvenster, dan verhuist dezelfde speler terug
  // naar de kaart en speelt zonder onderbreking verder.
  useEffect(() => {
    const naarKaart = async () => {
      if (!externRef.current && !isMacExtern(id)) return;
      window.dispatchEvent(new CustomEvent("gskin2:video-kaart-open", { detail: { videoId: id } }));
      zetExtern(false);
      wisMacExtern(id);
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const doel = beeldDoos.current?.getBoundingClientRect();
      const rect = doel && doel.width > 1 && doel.height > 1
        ? { x: doel.left, y: doel.top, breedte: doel.width, hoogte: doel.height }
        : {};
      try {
        const antwoord = await fetch("/native/youtube-speler/modus", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ modus: "kaart", ...rect }),
        });
        if (!antwoord.ok) throw Error();
        window.dispatchEvent(new Event("resize"));
      } catch {
        zetExtern(true);
        zetMacExtern(id);
      }
    };
    window.addEventListener("gskin2:video-popout-naar-kaart", naarKaart);
    return () => window.removeEventListener("gskin2:video-popout-naar-kaart", naarKaart);
  }, [id]);
  // Eén video tegelijk: start er een andere, dan stopt deze (zonder het
  // fragment of de voortgang kwijt te raken).
  useEffect(() => {
    const stop = (event: Event) => {
      const andere = (event as CustomEvent<{ id: string }>).detail?.id;
      if (andere === id || !gestartRef.current) return;
      if (macApp) {
        schrijfVoortgang(id, tijd.current);
        if (isMacPopout(id)) zetMacPopout(null);
        wisMacExtern(id);
        startVideo(false);
        zetExtern(false);
        zetSpeelt(false);
        wisAfspelendeVideo(id);
        return;
      }
      meldKijk(false,true);
      stoptSegment();
      startVideo(false);
      wisAfspelendeVideo(id);
    };
    window.addEventListener("gskin2:video-start", stop);
    return () => window.removeEventListener("gskin2:video-start", stop);
  }, [id]);
  // Ook een video die in de popout of de native speler eindigde, toont in de
  // kaart de laatste seconde en de volledige duur.
  useEffect(()=>{
    const eind=(event:Event)=>{
      if((event as CustomEvent<{id?:string}>).detail?.id!==id) return;
      const totaal=duurRef.current>0?duurRef.current:duur;
      if(totaal<=0) return;
      zetPositie(totaal);
      zetYoutubeLive({id,titel,kanaal,positie:totaal,duur:totaal});
    };
    window.addEventListener("gskin2:video-einde",eind);
    return ()=>window.removeEventListener("gskin2:video-einde",eind);
  },[id,titel,kanaal,duur]);

  // Play/pauze-knop naast het Media-label: toggle de actieve video.
  useEffect(() => {
    const toggle = (event: Event) => {
      const data = (event as CustomEvent<{ id: string; opdracht?: string }>).detail;
      if (data?.id !== id) return;
      if (macApp) {
        if (!gestartRef.current && !externRef.current) return;
        if (data.opdracht !== "pauseVideo") {
          void fetch("/native/youtube-speler/klik", { method: "POST" }).catch(() => undefined);
          return;
        }
        void fetch("/native/youtube-popout/bediening", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ opdracht: "pauseVideo" }),
        }).catch(() => undefined);
        return;
      }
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
    eindGemeld.current=false;
    // Nieuwe afspeelsessie (ook bij herkijken van een afgekeken video).
    kijk.current={begonnen:false,gestart:false,volledig:false};
    gespeeld.current=0;
    speeltSinds.current=null;
    laatstGemeld.current={gespeeld:-1,percentage:-1,volledig:false};
    sluitLosVenster();
    window.dispatchEvent(new CustomEvent("gskin2:video-start",{detail:{id}}));
    const beginSeconden = startPositie(id);
    tijd.current = beginSeconden;
    startAtRef.current = beginSeconden;
    zetStartAt(beginSeconden);
    zetPositie(beginSeconden);
    zetYoutubeLive({id,titel,kanaal,positie:beginSeconden,duur:duurRef.current>0?duurRef.current:undefined});
    if (macApp) {
      const doel = beeldDoos.current?.getBoundingClientRect();
      const rect = doel && doel.width > 1 && doel.height > 1
        ? { x: doel.left, y: doel.top, breedte: doel.width, hoogte: doel.height }
        : {};
      startVideo(true);
      zetExtern(false);
      zetMacPopout(id);
      wisMacExtern(id);
      zetAfspelendeVideo(id);
      void fetch("/native/youtube-speler/start", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, start: String(beginSeconden), titel, kanaal, kanaalId: kanaalIdSchoon ?? "", ingebed: true, ...rect }),
      }).then(antwoord => { if (!antwoord.ok) throw Error(); }).catch(() => {
        startVideo(false);
        if (isMacPopout(id)) zetMacPopout(null);
        wisMacExtern(id);
        wisAfspelendeVideo(id);
        volledigNaStart.current = false;
        meld("De video kon niet worden gestart.");
      });
      return;
    }
    // Een al eerder geopende kaart heeft nog een iframe; start die opnieuw
    // vanuit het begin in plaats van alleen de state om te zetten.
    if (gestartRef.current && speler.current?.contentWindow) {
      startVerbinden();
      stuur("seekTo", [beginSeconden, true]);
      startVideo(true);
      stuur("playVideo");
      return;
    }
    startVideo(true);
  };
  const bedienPopout=(opdracht:string,waarde?:number)=>{
    if(macApp){
      void fetch("/native/youtube-popout/bediening",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({opdracht,...(waarde!==undefined?{waarde}:{})})}).then(antwoord=>{if(!antwoord.ok && opdracht==="fullscreen") meld("Volledig scherm kon niet worden ingesteld.");}).catch(()=>{if(opdracht==="fullscreen") meld("Volledig scherm kon niet worden ingesteld.");});
      return;
    }
    bedienLosVenster(id,opdracht,waarde);
  };
  const hoofdKnop = () => {
    if (macApp) {
      if (!gestartRef.current) { begin(); return; }
      if (zichtSpeelt) { bedienPopout("pauseVideo"); return; }
      // Afspelen start alleen na een echte klik in het spelervenster;
      // simuleer die klik in plaats van een playVideo-commando.
      void fetch("/native/youtube-speler/klik", { method: "POST" }).catch(() => undefined);
      return;
    }
    if (extern) { bedienPopout(zichtSpeelt?"pauseVideo":"playVideo"); return; }
    if (!gestartRef.current) { begin(); return; }
    if (speeltSinds.current !== null) stuur("pauseVideo"); else stuur("playVideo");
  };
  const stop = () => {
    if (macApp) {
      if (!gestartRef.current && !externRef.current) return;
      schrijfVoortgang(id, tijd.current);
      void fetch("/native/youtube-popout/close",{method:"POST"}).catch(()=>undefined);
      return;
    }
    if (extern) {
      sluitLosVenster();
      zetExtern(false);
      return;
    }
    stopHandmatig.current = true; stuur("stopVideo");
  };
  const toggleMute = () => {
    const volgende=!muted;
    zetMuted(volgende);
    if (macApp) { if (gestartRef.current || externRef.current) bedienPopout(volgende?"mute":"unMute"); return; }
    if (extern) { bedienPopout(volgende?"mute":"unMute"); return; }
    if (volgende) stuur("mute"); else stuur("unMute");
  };
  const volledigNaStart = useRef(false);
  useEffect(() => {
    if (!macApp || !gestart || !volledigNaStart.current || videoStatus.id !== id || !videoStatus.speelt) return;
    volledigNaStart.current = false;
    bedienPopout("fullscreen");
  }, [macApp, gestart, videoStatus.id, videoStatus.speelt, id]);
  const volledigScherm = () => {
    if (macApp) {
      if (gestartRef.current || externRef.current) bedienPopout("fullscreen");
      else { volledigNaStart.current = true; begin(); }
      return;
    }
    if (extern) { bedienPopout("fullscreen"); return; }
    const doel = spelerDoos.current as (HTMLDivElement & { webkitRequestFullscreen?: () => void }) | null;
    if (doel?.requestFullscreen) void doel.requestFullscreen().catch(() => meld("Volledig scherm kon niet worden ingesteld."));
    else doel?.webkitRequestFullscreen?.();
  };
  const popoutKnop = () => {
    if (extern) { bedienPopout("focus"); return; }
    void los();
  };
  const terugNaarKaart = () => {
    if (macApp) {
      void fetch("/native/youtube-popout/terug", { method: "POST" }).catch(() => undefined);
      return;
    }
    window.dispatchEvent(new CustomEvent("gskin2:video-terug", { detail: { id } }));
  };
  const autoplayGedaan=useRef(false);
  useEffect(()=>{
    if(!autoplay){ autoplayGedaan.current=false; return; }
    if(autoplayGedaan.current || extern) return;
    autoplayGedaan.current=true;
    begin();
  },[autoplay, extern]);
  useEffect(()=>{
    if(!macApp || !gestart || extern) return;
    let raf=0;
    let overgangRaf=0;
    let overgangTimer: number | null = null;
    const stuur=()=>{
      raf=0;
      const el=beeldDoos.current;
      if(!el) return;
      const r=el.getBoundingClientRect();
      const kader=el.closest<HTMLElement>(".gskin2-context-inhoud")?.getBoundingClientRect();
      const links=Math.max(kader?.left ?? 0,0);
      const boven=Math.max(kader?.top ?? 0,0);
      const rechts=Math.min(kader?.right ?? window.innerWidth,window.innerWidth);
      const onder=Math.min(kader?.bottom ?? window.innerHeight,window.innerHeight);
      const x=Math.max(r.left,links);
      const y=Math.max(r.top,boven);
      const breedte=Math.min(r.right,rechts)-x;
      const hoogte=Math.min(r.bottom,onder)-y;
      const kolomVerborgen=getComputedStyle(el).visibility==="hidden";
      const zichtbaar=!kolomVerborgen && kaartOpen && r.width>1 && r.height>1 && breedte>0.5 && hoogte>0.5;
      void fetch("/native/youtube-speler/positie",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({
          x:zichtbaar?x:r.left, y:zichtbaar?y:r.top,
          breedte:zichtbaar?breedte:1, hoogte:zichtbaar?hoogte:1,
          zichtbaar, offset_x:zichtbaar?x-r.left:0, offset_y:zichtbaar?y-r.top:0,
          volle_breedte:r.width, volle_hoogte:r.height,
          volgorde:++positieVolgorde,
        })}).then(r=>{if(r.ok&&zichtbaar&&email)neemMacInstellingenSpeler(email,id);}).catch(()=>undefined);
    };
    const plan=()=>{ if(!raf) raf=requestAnimationFrame(stuur); };
    // De linkerkolom schuift met een CSS-transform weg (of terug via peek/open).
    // Volg die overgang even per frame, zodat de native videolaag meeschuift en
    // buiten beeld ook echt verborgen wordt.
    const volgOvergang=()=>{
      if(overgangTimer!==null) window.clearTimeout(overgangTimer);
      if(overgangRaf) cancelAnimationFrame(overgangRaf);
      const tot=performance.now()+340;
      const stap=()=>{
        stuur();
        if(performance.now()<tot) overgangRaf=requestAnimationFrame(stap);
      };
      overgangRaf=requestAnimationFrame(stap);
      overgangTimer=window.setTimeout(()=>{ stuur(); }, 360);
    };
    stuur();
    if(!kaartOpen) return ()=>{
      if(raf) cancelAnimationFrame(raf);
      if(overgangRaf) cancelAnimationFrame(overgangRaf);
      if(overgangTimer!==null) window.clearTimeout(overgangTimer);
    };
    window.addEventListener("scroll",plan,true);
    window.addEventListener("resize",plan);
    const kijker=new ResizeObserver(plan);
    if(beeldDoos.current) kijker.observe(beeldDoos.current);
    const kolommen=beeldDoos.current?.closest<HTMLElement>(".gskin2-columns");
    const mutaties=kolommen ? new MutationObserver(volgOvergang) : null;
    mutaties?.observe(kolommen!, { attributes: true, attributeFilter: ["data-links-weg", "data-links-peek", "data-links-overgang"] });
    const eerstePlan=window.setTimeout(plan,80);
    const tweedePlan=window.setTimeout(plan,260);
    // Vangnet: na een schermwissel (monitor ontkoppelen) kan het ingebedde
    // venster op het verdwenen scherm achterblijven; stuur daarom periodiek
    // de actuele positie door.
    const periodiek=window.setInterval(plan,2000);
    return ()=>{
      window.removeEventListener("scroll",plan,true);
      window.removeEventListener("resize",plan);
      kijker.disconnect();
      mutaties?.disconnect();
      window.clearTimeout(eerstePlan);
      window.clearTimeout(tweedePlan);
      window.clearInterval(periodiek);
      if(overgangTimer!==null) window.clearTimeout(overgangTimer);
      if(raf) cancelAnimationFrame(raf);
      if(overgangRaf) cancelAnimationFrame(overgangRaf);
    };
  },[macApp,gestart,extern,kaartOpen,id]);
  return <div className="space-y-2">
    <div ref={spelerDoos} className="gskin2-speler">
      {extern ? (
        <button type="button" className="gskin2-speler-popout" title="Video terug naar de kaart halen"
          aria-label="Video terug naar de kaart halen" onClick={terugNaarKaart}>
          Video wordt afgespeeld in de popout,
          <br />
          klik om terug te halen.
        </button>
      ) : (
        <div ref={beeldDoos} className="aspect-video w-full min-h-[200px] overflow-hidden rounded-[13px] bg-black">
          {macApp ? (
            gestart ? <div className="h-full w-full" aria-hidden="true"/> : (
              <img src={"https://i.ytimg.com/vi/"+id+"/mqdefault.jpg"} alt="" referrerPolicy="no-referrer"
                style={{width:"100%",height:"100%",objectFit:"cover",margin:0,display:"block"}}/>
            )
          ) : !gestart ? (
            <img src={"https://i.ytimg.com/vi/"+id+"/mqdefault.jpg"} alt="" referrerPolicy="no-referrer"
              style={{width:"100%",height:"100%",objectFit:"cover",margin:0,display:"block"}}/>
          ) : (
            <iframe ref={speler} title={titel} src={bron+(startAt>0?"&start="+startAt:"&autoplay=1")} className="pointer-events-none h-full w-full border-0" allowFullScreen
              allow="autoplay; encrypted-media; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin"
              onLoad={()=>startVerbinden()}/>
          )}
        </div>
      )}
      <div className="gskin2-speler-tijdlijn">
        <input type="range" className="gskin2-speler-seek" min={0} max={Math.max(zichtDuur||0,zichtPositieVeilig)||1} step={1}
          value={zichtPositieVeilig} disabled={!zichtDuur} aria-label="Voortgang"
          onPointerDown={()=>{schuift.current=true;}}
          onChange={event=>{
            const n=Number(event.target.value);
            zetPositie(n);
            if (extern || (macApp && gestartRef.current)) {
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
        <button type="button" className="gskin2-speler-knop" aria-label={stem==="like"?"Like intrekken":"Like"} title={stem==="like"?"Like intrekken":"Like"} aria-pressed={stem==="like"} onClick={()=>kiesStem("like")}>
          <ThumbsUp size={16} strokeWidth={1.8} fill={stem==="like"?"currentColor":"none"} aria-hidden/>
        </button>
        <button type="button" className="gskin2-speler-knop" aria-label={stem==="dislike"?"Dislike intrekken":"Dislike"} title={stem==="dislike"?"Dislike intrekken":"Dislike"} aria-pressed={stem==="dislike"} onClick={()=>kiesStem("dislike")}>
          <ThumbsDown size={16} strokeWidth={1.8} fill={stem==="dislike"?"currentColor":"none"} aria-hidden/>
        </button>
        <div className="gskin2-speler-rechts">
          <button type="button" className="gskin2-speler-knop" aria-label="Volledig scherm" title="Volledig scherm" onClick={volledigScherm}>
            <Maximize size={16} aria-hidden/>
          </button>
          <button type="button" className="gskin2-speler-knop" aria-label={extern?"Pop-out naar voren halen":"Pop-out"} title={extern?"Pop-out naar voren halen":"Pop-out"} onClick={popoutKnop}>
            <ArrowUpRight size={16} aria-hidden/>
          </button>
          {bewaaractie && <div className="gskin2-speler-acties">{bewaaractie}</div>}
        </div>
      </div>
    </div>
    {melding && <p role="status">{melding}</p>}
  </div>;
}
