"use client";
import {useEffect,useRef,useState} from "react";
import type {Map as VectorMap} from "maplibre-gl";
import {groveMobieleLocatie,volgendeMobieleKaart,MOBIELE_VECTOR_ZOOM,type MobieleKaartCentrum} from "@/lib/gev/mobiele-kaartrust";
import {maakVectorKaartStijl,pasVectorPaletToe,VECTOR_ATTRIBUTION_URL} from "@/lib/gev/kaart-vector-stijl";
import {laadVectorEngine} from "@/lib/gev/kaart-vector-engine";
import {webKaartToegestaan} from "@/lib/gev/kaart-platform";

function mobieleKaartBeschikbaar(){
 // The private Mac page deliberately has no-referrer. Do not expose its
 // origin to a public map provider; this remains a public phone decoration.
 return window.isSecureContext && navigator.onLine!==false && !!navigator.geolocation && !document.documentElement.hasAttribute("data-focus-private") && !webKaartToegestaan() && matchMedia("(pointer: coarse)").matches;
}
export function MobieleKaartRust({cards=false}:{cards?:boolean}){
 const vak=useRef<HTMLDivElement>(null),laatste=useRef<MobieleKaartCentrum|null>(null);
 const [geladen,zetGeladen]=useState(false);
 useEffect(()=>{
  let watcher:number|undefined,generatie=0,geweigerd=false,weg=false;
  let kaart:VectorMap|null=null,maakGeneratie:number|null=null,rendererMislukt=false;
  const coarse=matchMedia("(pointer: coarse)"),breed=matchMedia("(min-width:1024px)"),standalone=matchMedia("(display-mode:standalone)"),rustigeBeweging=matchMedia("(prefers-reduced-motion: reduce)");
  const donker=()=>document.documentElement.classList.contains("dark");
  const actief=(id:number)=>id===generatie&&!weg&&document.visibilityState==="visible"&&mobieleKaartBeschikbaar();
  const wis=()=>{
   generatie++;maakGeneratie=null;
   if(watcher!==undefined){navigator.geolocation.clearWatch(watcher);watcher=undefined;}
   laatste.current=null;const oud=kaart;kaart=null;oud?.remove();zetGeladen(false);
  };
  // One noninteractive vector viewer is created only after an accepted local
  // coarse GPS fix. Hidden/denied/offline phone state removes the renderer,
  // clears the fix and invalidates an in-flight lazy import.
  const maak=async(id:number)=>{
   if(kaart||rendererMislukt||maakGeneratie===id||!actief(id))return;maakGeneratie=id;
   try{
    const {Map}=await laadVectorEngine(1);
    const el=vak.current,p=laatste.current;if(!el||!p||!actief(id)||kaart)return;
    const m=new Map({container:el,style:maakVectorKaartStijl(null,donker()),center:[p.lon,p.lat],zoom:MOBIELE_VECTOR_ZOOM,pitch:0,bearing:0,interactive:false,attributionControl:false,maxTileCacheSize:32,refreshExpiredTiles:false,pixelRatio:Math.min(1.5,window.devicePixelRatio||1),
      transformRequest:url=>({url,credentials:"same-origin",referrerPolicy:"origin"})});
    kaart=m;
    m.on("error",()=>{/* No raw provider error, private origin, or coordinates in logs. */});
    m.once("load",()=>{if(kaart===m&&actief(id)){pasVectorPaletToe(m,null,donker());const huidig=laatste.current;if(huidig&&huidig!==p)m.jumpTo({center:[huidig.lon,huidig.lat]});zetGeladen(true);}});
   }catch{if(actief(id)){rendererMislukt=true;kaart?.remove();kaart=null;zetGeladen(false);}}
   finally{if(maakGeneratie===id)maakGeneratie=null;}
  };
  const centreer=(vorige:MobieleKaartCentrum|null,next:MobieleKaartCentrum,id:number)=>{
   const m=kaart;if(!m){void maak(id);return;}
   const center:[number,number]=[next.lon,next.lat];
   if(vorige&&!rustigeBeweging.matches&&Math.hypot(next.x-vorige.x,next.y-vorige.y)<128){m.easeTo({center,duration:1000});}
   else m.jumpTo({center});
  };
  const start=()=>{
   if(weg||geweigerd||document.visibilityState!=="visible"||!mobieleKaartBeschikbaar()){if(watcher!==undefined||laatste.current||kaart)wis();return;}
   if(watcher!==undefined)return;const id=++generatie;
   try{watcher=navigator.geolocation.watchPosition(pos=>{
    if(!actief(id)||!Number.isFinite(pos.coords.accuracy)||pos.coords.accuracy>3000)return;
    const p=groveMobieleLocatie(pos.coords.latitude,pos.coords.longitude);if(!p)return;
    const vorige=laatste.current,next=volgendeMobieleKaart(vorige,p,performance.now());if(!next||next===vorige)return;
    laatste.current=next;centreer(vorige,next,id);
   },err=>{if(id!==generatie)return;if(err.code===1){geweigerd=true;wis();}else if(!laatste.current){zetGeladen(false);}}, {enableHighAccuracy:false,maximumAge:30000,timeout:20000});}catch{geweigerd=true;wis();}
  };
  const verberg=()=>{weg=true;wis();};const toon=()=>{weg=false;start();};
  const wijzig=()=>{if(document.visibilityState!=="visible"||!mobieleKaartBeschikbaar())wis();else start();};
  const ro=new ResizeObserver(()=>{if(kaart&&document.visibilityState==="visible")kaart.resize();});if(vak.current)ro.observe(vak.current);
  let laatsteDonker=donker();const thema=new MutationObserver(()=>{const nu=donker();if(nu!==laatsteDonker){laatsteDonker=nu;if(kaart?.getStyle()?.layers?.length)pasVectorPaletToe(kaart,null,nu);}});thema.observe(document.documentElement,{attributes:true,attributeFilter:["class"]});start();
  coarse.addEventListener("change",wijzig);breed.addEventListener("change",wijzig);standalone.addEventListener("change",wijzig);document.addEventListener("visibilitychange",wijzig);window.addEventListener("online",wijzig);window.addEventListener("offline",wijzig);window.addEventListener("pagehide",verberg);window.addEventListener("pageshow",toon);document.addEventListener("freeze",verberg);document.addEventListener("resume",toon);
  return()=>{weg=true;generatie++;if(watcher!==undefined)navigator.geolocation.clearWatch(watcher);laatste.current=null;kaart?.remove();kaart=null;ro.disconnect();thema.disconnect();coarse.removeEventListener("change",wijzig);breed.removeEventListener("change",wijzig);standalone.removeEventListener("change",wijzig);document.removeEventListener("visibilitychange",wijzig);window.removeEventListener("online",wijzig);window.removeEventListener("offline",wijzig);window.removeEventListener("pagehide",verberg);window.removeEventListener("pageshow",toon);document.removeEventListener("freeze",verberg);document.removeEventListener("resume",toon);};
 },[]);
 return <>
  <div ref={vak} className="mobiele-kaartrust" aria-hidden="true" data-geladen={geladen}/>
  {geladen&&<span className={`mobiele-kaartrust-bron${cards?" mobiele-kaartrust-bron--cards":""}`}><a href={VECTOR_ATTRIBUTION_URL} target="_blank" rel="noopener noreferrer">OpenFreeMap</a> · © <a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">OpenMapTiles</a> · Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a></span>}
 </>;
}
