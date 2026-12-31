"use client";
import {useLayoutEffect,useRef,type ReactNode,type RefObject} from "react";

/** Measure each actual button's layout coordinates, including the optional
 * first tab. One CSS transition moves the existing line; no layoutId or
 * matrix/WAAPI interpolation that may snap when the target is exactly zero. */
export function GskinContextTabs({navRef,children}:{navRef:RefObject<HTMLElement|null>;children:ReactNode}){
 const streep=useRef<HTMLSpanElement>(null),laatste=useRef<{links:number;breedte:number}|null>(null);
 useLayoutEffect(()=>{
  const nav=navRef.current,lijn=streep.current;if(!nav||!lijn)return;
  const knoppen=Array.from(nav.querySelectorAll<HTMLButtonElement>(":scope > button"));
  const teken=()=>{
   const actief=knoppen.find(k=>k.getAttribute("aria-pressed")==="true");
   if(!actief||!nav.clientWidth||!actief.offsetWidth){lijn.removeAttribute("data-beweeg");laatste.current=null;lijn.style.width="0px";return;}
   const doel={links:actief.offsetLeft,breedte:actief.offsetWidth};
   const vorig=laatste.current;if(vorig?.links===doel.links&&vorig.breedte===doel.breedte)return;
   if(vorig)lijn.setAttribute("data-beweeg","true");
   else lijn.removeAttribute("data-beweeg");
   // Commit the initial nonanimated style before enabling transitions on a
   // later selection, even if React commits both changes in one frame.
   if(!vorig){lijn.style.left=doel.links+"px";lijn.style.width=doel.breedte+"px";void lijn.offsetWidth;}
   else {lijn.style.left=doel.links+"px";lijn.style.width=doel.breedte+"px";}
   laatste.current=doel;
  };
  teken();const observer=new ResizeObserver(teken);observer.observe(nav);knoppen.forEach(k=>observer.observe(k));window.addEventListener("resize",teken);
  return()=>{observer.disconnect();window.removeEventListener("resize",teken);};
 });
 return <nav ref={navRef} className="atelier-tabs gskin2-context-tabs" aria-label="Context">{children}<span ref={streep} className="gskin2-context-streep" aria-hidden="true"/></nav>;
}
