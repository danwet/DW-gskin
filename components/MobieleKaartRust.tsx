"use client";
import {useEffect,useRef,useState} from "react";
import {groveMobieleLocatie,volgendeMobieleKaart,zichtbareMobieleTegels,MOBIELE_TEGEL,type MobieleKaartCentrum,type MobieleTegel} from "@/lib/gev/mobiele-kaartrust";
import {webKaartToegestaan} from "@/lib/gev/kaart-platform";

function mobieleKaartBeschikbaar(){
 // Private Mac access deliberately has no-referrer; never expose its host
 // to an external provider merely to draw decoration. Mobile browser only.
 return window.isSecureContext && !!navigator.geolocation && !document.documentElement.hasAttribute("data-focus-private") && !webKaartToegestaan() && matchMedia("(pointer: coarse)").matches;
}
export function MobieleKaartRust({cards=false}:{cards?:boolean}){
 const vak=useRef<HTMLDivElement>(null),laatste=useRef<MobieleKaartCentrum|null>(null);
 const [centrum,zetCentrum]=useState<MobieleKaartCentrum|null>(null),[maat,zetMaat]=useState({breedte:0,hoogte:0});
 const [geladen,zetGeladen]=useState(false),[tegels,zetTegels]=useState<MobieleTegel[]>([]),[schuif,zetSchuif]=useState(false);
 useEffect(()=>{
  let watcher:number|undefined,generatie=0,geweigerd=false,weg=false;
  const coarse=matchMedia("(pointer: coarse)"),breed=matchMedia("(min-width:1024px)"),standalone=matchMedia("(display-mode:standalone)");
  const wis=()=>{generatie++;if(watcher!==undefined){navigator.geolocation.clearWatch(watcher);watcher=undefined;}laatste.current=null;zetCentrum(null);zetTegels([]);zetGeladen(false);zetSchuif(false);};
  const start=()=>{
   if(weg||geweigerd||document.visibilityState!=="visible"||!mobieleKaartBeschikbaar()){if(watcher!==undefined||laatste.current)wis();return;}
   if(watcher!==undefined)return;const id=++generatie;
   try{watcher=navigator.geolocation.watchPosition(pos=>{
    if(id!==generatie||weg||document.visibilityState!=="visible"||!mobieleKaartBeschikbaar())return;
    if(!Number.isFinite(pos.coords.accuracy)||pos.coords.accuracy>3000)return;
    const p=groveMobieleLocatie(pos.coords.latitude,pos.coords.longitude);if(!p)return;
    const vorige=laatste.current,next=volgendeMobieleKaart(vorige,p,performance.now());if(!next||next===vorige)return;
    zetSchuif(!!vorige&&Math.hypot(next.x-vorige.x,next.y-vorige.y)<128);laatste.current=next;zetCentrum(next);
   },err=>{if(id!==generatie)return;if(err.code===1){geweigerd=true;wis();}else if(!laatste.current){zetCentrum(null);zetTegels([]);zetGeladen(false);}}, {enableHighAccuracy:false,maximumAge:30000,timeout:20000});}catch{geweigerd=true;wis();}
  };
  const verberg=()=>{weg=true;wis();};const toon=()=>{weg=false;start();};
  const wijzig=()=>{if(document.visibilityState!=="visible")wis();else start();};
  const meet=()=>{const el=vak.current;if(el)zetMaat({breedte:el.clientWidth,hoogte:el.clientHeight});};
  const ro=new ResizeObserver(meet);if(vak.current)ro.observe(vak.current);meet();start();
  coarse.addEventListener("change",wijzig);breed.addEventListener("change",wijzig);standalone.addEventListener("change",wijzig);document.addEventListener("visibilitychange",wijzig);window.addEventListener("pagehide",verberg);window.addEventListener("pageshow",toon);document.addEventListener("freeze",verberg);document.addEventListener("resume",toon);
  return()=>{weg=true;generatie++;if(watcher!==undefined)navigator.geolocation.clearWatch(watcher);laatste.current=null;ro.disconnect();coarse.removeEventListener("change",wijzig);breed.removeEventListener("change",wijzig);standalone.removeEventListener("change",wijzig);document.removeEventListener("visibilitychange",wijzig);window.removeEventListener("pagehide",verberg);window.removeEventListener("pageshow",toon);document.removeEventListener("freeze",verberg);document.removeEventListener("resume",toon);};
 },[]);
 useEffect(()=>{
  if(!centrum||document.visibilityState!=="visible")return;const huidig=zichtbareMobieleTegels(centrum,maat.breedte,maat.hoogte);zetTegels(oud=>schuif?[...huidig,...oud.filter(t=>!huidig.some(h=>h.key===t.key))].slice(0,64):huidig);
  // Retain already-displayed edge tiles just during the visual glide; do
  // not request any tile outside the current visible viewport in advance.
  const timer=window.setTimeout(()=>zetTegels(huidig),1100);return()=>window.clearTimeout(timer);
 },[centrum,maat.breedte,maat.hoogte,schuif]);
 return <>
  <div ref={vak} className="mobiele-kaartrust" aria-hidden="true" data-geladen={geladen&&!!centrum}>
   {centrum&&<div className="mobiele-kaartrust-tegels" data-schuif={schuif} style={{transform:`translate3d(${maat.breedte/2-centrum.x}px,${maat.hoogte/2-centrum.y}px,0)`}}>
    {tegels.map(t=><img key={t.key} src={t.url} alt="" decoding="async" referrerPolicy="origin" draggable={false} width={MOBIELE_TEGEL} height={MOBIELE_TEGEL} style={{left:t.x,top:t.y}} onLoad={()=>{if(laatste.current&&document.visibilityState==="visible")zetGeladen(true);}}/>)}
   </div>}
  </div>
  {geladen&&centrum&&<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className={`mobiele-kaartrust-bron${cards?" mobiele-kaartrust-bron--cards":""}`}>© OpenStreetMap contributors</a>}
 </>;
}
