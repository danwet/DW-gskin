"use client";
import dynamic from "next/dynamic";
import {useEffect,useState,type ReactNode} from "react";
import {webKaartToegestaan} from "@/lib/gev/kaart-platform";

export type FocusKaartProps={account:string;verborgen:boolean;privacyOccluded?:boolean;rustKlikVrij?:boolean;actief:boolean;onActief:(active:boolean)=>void;onGereed:(ready:boolean)=>void;onRustGereed?:()=>void;inboxStatus?:ReactNode};
const WebKaart=dynamic(()=>import("./FocusKaartDesktop").then(m=>m.FocusKaart),{ssr:false,loading:()=>null});
/** Next desktop-browser only; the Mac Vite alias still mounts the native
 * capability directly. A narrow or mobile PWA never renders this component. */
export function FocusKaart(props:FocusKaartProps){
 const [breed,setBreed]=useState(false);
 useEffect(()=>{const media=window.matchMedia("(min-width:1024px)");const update=()=>setBreed(webKaartToegestaan());update();media.addEventListener("change",update);return()=>media.removeEventListener("change",update);},[]);
 return breed?<WebKaart {...props} platform="web"/>:null;
}
