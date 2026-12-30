"use client";
import {useSyncExternalStore} from "react";
import {bredeInstellingenToegestaan} from "./desktop-settings";

const queries=["(min-width: 1024px)","(display-mode: standalone)","(pointer: coarse)"] as const;
function webBreed(){
  if(typeof window==="undefined")return false;
  return bredeInstellingenToegestaan({native:false,breed:window.matchMedia(queries[0]).matches,
    iosStandalone:(navigator as Navigator&{standalone?:boolean}).standalone===true,
    touchStandalone:window.matchMedia(queries[1]).matches&&window.matchMedia(queries[2]).matches,
    privateMobile:document.documentElement.hasAttribute("data-focus-private")});
}
function subscribe(update:()=>void){
  const media=queries.map(q=>window.matchMedia(q));
  media.forEach(m=>m.addEventListener("change",update));
  return ()=>media.forEach(m=>m.removeEventListener("change",update));
}
/** Only selects layout; never grants native API privileges. */
export function useBredeInstellingen(native:boolean){
  return useSyncExternalStore(subscribe,()=>native||webBreed(),()=>native);
}
