"use client";
import {useLayoutEffect,useRef,type ReactNode,type RefObject} from "react";

/** A single persistent underline shared by every context tab, including the
 * conditional Thuis tab. Animate explicit geometry, also when left is 0. */
export function GskinContextTabs({navRef,children}:{navRef:RefObject<HTMLElement|null>;children:ReactNode}){
 const streep=useRef<HTMLSpanElement>(null),laatste=useRef<{links:number;breedte:number}|null>(null),animatie=useRef<Animation|null>(null);
 useLayoutEffect(()=>{
  const nav=navRef.current,lijn=streep.current;if(!nav||!lijn)return;
  const knoppen=Array.from(nav.querySelectorAll<HTMLButtonElement>(":scope > button"));
  const teken=()=>{
   const actief=knoppen.find(k=>k.getAttribute("aria-pressed")==="true");
   const doel=actief?{links:actief.offsetLeft,breedte:actief.offsetWidth}:{links:0,breedte:0};
   const vorig=laatste.current;if(vorig?.links===doel.links&&vorig.breedte===doel.breedte)return;
   const stijl=getComputedStyle(lijn),van={transform:stijl.transform==="none"?`translate3d(${vorig?.links??0}px,0,0)`:stijl.transform,width:stijl.width};
   animatie.current?.cancel();animatie.current=null;
   const naar={transform:`translate3d(${doel.links}px,0,0)`,width:`${doel.breedte}px`};Object.assign(lijn.style,naar);laatste.current=doel;
   if(vorig&&vorig.breedte>0&&doel.breedte>0&&typeof lijn.animate==="function"&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches){
    const a=lijn.animate([van,naar],{duration:280,easing:"cubic-bezier(.2,.8,.2,1)"});animatie.current=a;
    a.onfinish=()=>{if(animatie.current===a)animatie.current=null;};
   }
  };
  teken();const observer=new ResizeObserver(teken);observer.observe(nav);knoppen.forEach(k=>observer.observe(k));window.addEventListener("resize",teken);
  return()=>{observer.disconnect();window.removeEventListener("resize",teken);};
 });
 useLayoutEffect(()=>()=>{animatie.current?.cancel();animatie.current=null;laatste.current=null;},[]);
 return <nav ref={navRef} className="atelier-tabs gskin2-context-tabs" aria-label="Context">{children}<span ref={streep} className="gskin2-context-streep" aria-hidden="true"/></nav>;
}
