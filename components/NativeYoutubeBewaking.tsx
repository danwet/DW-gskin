"use client";
import {useEffect} from "react";
import {leesYoutubeLive,zetYoutubeLive,wisYoutubeLive} from "@/lib/youtube-live";
import {meldLokaalKijkmoment} from "@/lib/youtube-historie";
import {isMacPopout,zetMacPopout,wisMacExtern,meldVideoStatus,wisAfspelendeVideo,leesMacInstellingenSpeler,wisMacInstellingenSpeler} from "@/lib/video-status";
const VIDEO=/^[a-zA-Z0-9_-]{11}$/;
/** One owner-bound listener for the existing native player, even in settings. */
export function useNativeYoutubeBewaking(account:string|undefined,desktop:boolean,pathname:string){
 useEffect(()=>{if(!desktop||!account||pathname==="/"||/^\/instellingen(?:\/|$)/.test(pathname))return;const id=wisMacInstellingenSpeler(account);if(id){if(isMacPopout(id))zetMacPopout(null);wisMacExtern(id);wisAfspelendeVideo(id);wisYoutubeLive(id);void fetch("/native/youtube-popout/close",{method:"POST",keepalive:true}).catch(()=>{});}},[desktop,account,pathname]);
 useEffect(()=>{
  if(!desktop||!account)return;const eindeGemeld=new Set<string>();
  const eind=(id:string,extra?:{titel?:string;kanaal?:string;duur?:number;seconden?:number})=>{
   if(eindeGemeld.has(id))return;eindeGemeld.add(id);
   try{const p=JSON.parse(localStorage.getItem("gskin2-yt-voortgang")||"{}");if(p&&id in p){delete p[id];localStorage.setItem("gskin2-yt-voortgang",JSON.stringify(p));}}catch{}
   const live=leesYoutubeLive(),v=live?.id===id?live:null,duur=extra?.duur&&extra.duur>0?Math.round(extra.duur):v?.duur?Math.round(v.duur):undefined;
   meldLokaalKijkmoment(account,{videoId:id,titel:(extra?.titel||v?.titel||"YouTube-video").slice(0,200),kanaal:(extra?.kanaal||v?.kanaal||"").slice(0,100),volledig:true,gespeeld:Math.max(0,Math.round(extra?.seconden??v?.positie??duur??0)),duur,percentage:1});
   wisAfspelendeVideo(id);window.dispatchEvent(new CustomEvent("gskin2:video-einde",{detail:{id}}));
   if(leesMacInstellingenSpeler(account,id)){wisMacInstellingenSpeler(account);if(isMacPopout(id))zetMacPopout(null);wisMacExtern(id);wisYoutubeLive(id);void fetch("/native/youtube-popout/close",{method:"POST",keepalive:true}).catch(()=>{});}
  };
  const voortgang=(event:Event)=>{const v=(event as CustomEvent).detail;if(!v||!VIDEO.test(v.id)||!isMacPopout(v.id)||typeof v.seconden!=="number"||!Number.isFinite(v.seconden)||v.seconden<0)return;const duur=typeof v.duur==="number"&&Number.isFinite(v.duur)&&v.duur>0?v.duur:undefined;
   const titel=typeof v.titel==="string"?v.titel:undefined,kanaal=typeof v.kanaal==="string"?v.kanaal:undefined;
   if(duur&&v.seconden>=duur){eind(v.id,{titel,kanaal,duur,seconden:v.seconden});return;}
   eindeGemeld.delete(v.id);try{const p=JSON.parse(localStorage.getItem("gskin2-yt-voortgang")||"{}");if(v.seconden>=1){p[v.id]=Math.floor(v.seconden);localStorage.setItem("gskin2-yt-voortgang",JSON.stringify(p));}}catch{}
   zetYoutubeLive({id:v.id,positie:v.seconden,titel,kanaal,duur});
  };
  const status=(event:Event)=>{const v=(event as CustomEvent).detail;if(!v||!VIDEO.test(v.id)||!isMacPopout(v.id))return;if(v.staat===1){eindeGemeld.delete(v.id);meldVideoStatus(v.id,true);}else if(v.staat===2)meldVideoStatus(v.id,false);else if(v.staat===0)eind(v.id);};
  const close=()=>{const id=wisMacInstellingenSpeler(account);if(id){if(isMacPopout(id))zetMacPopout(null);wisMacExtern(id);wisAfspelendeVideo(id);wisYoutubeLive(id);}};
  window.addEventListener("gskin2:youtube-voortgang",voortgang);window.addEventListener("gskin2:video-popout-status",status);window.addEventListener("gskin2:video-popout-terug",close);
  return()=>{window.removeEventListener("gskin2:youtube-voortgang",voortgang);window.removeEventListener("gskin2:video-popout-status",status);window.removeEventListener("gskin2:video-popout-terug",close);const id=wisMacInstellingenSpeler(account);if(id){if(isMacPopout(id))zetMacPopout(null);wisMacExtern(id);wisAfspelendeVideo(id);wisYoutubeLive(id);void fetch("/native/youtube-popout/close",{method:"POST",keepalive:true}).catch(()=>{});}};
 },[account,desktop]);
}
