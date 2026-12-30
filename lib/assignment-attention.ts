"use client";
import {useEffect,useState} from "react";
import {abonneerSchermLock} from "./achtergrond-poll";
const norm=(s:string)=>s.trim().toLowerCase();
const GEEN_REFS:readonly string[]=[];
type BesluitAandacht={available:boolean;refs:readonly string[]};
const ONBEKEND:BesluitAandacht={available:false,refs:GEEN_REFS};
export function leesBesluitAandacht(value:unknown,owner?:string):BesluitAandacht{
 if(!value||typeof value!=="object")return ONBEKEND;
 const d=value as {account?:unknown;available?:unknown;awaiting?:unknown;awaitingRefs?:unknown};
 if(owner!==undefined&&(typeof d.account!=="string"||norm(d.account)!==norm(owner)))return ONBEKEND;
 if(d.available!==true||typeof d.awaiting!=="boolean"||!Array.isArray(d.awaitingRefs)||d.awaitingRefs.length>64||!d.awaitingRefs.every(r=>typeof r==="string"&&/^[0-9]{4}-[0-9]{4,12}$/.test(r))||new Set(d.awaitingRefs).size!==d.awaitingRefs.length||d.awaiting!==(d.awaitingRefs.length>0))return ONBEKEND;
 return {available:true,refs:[...d.awaitingRefs].sort()};
}

export function wachtOpBesluit(value:unknown,owner?:string){
 if(!value||typeof value!=="object")return false;
 const d=value as {account?:unknown;available?:unknown;awaiting?:unknown};
 if(owner!==undefined&&(typeof d.account!=="string"||norm(d.account)!==norm(owner)))return false;
 return d.available===true&&d.awaiting===true;
}
/** Native central assignment metadata only: initial/unlock/foreground read
 * plus durable transition events. No polling, conversation content or audio. */
export function useAssignmentAttention(account:string|undefined,native:boolean){
 const eigenaar=account?norm(account):"";
 const [state,setState]=useState<{owner:string;aandacht:BesluitAandacht}>({owner:"",aandacht:ONBEKEND});
 useEffect(()=>{
  if(!native||!eigenaar)return;
  let alive=true,locked=true,version=0,controller:AbortController|null=null;
  const clear=()=>{version++;controller?.abort();controller=null;setState({owner:eigenaar,aandacht:ONBEKEND});};
  const read=()=>{
   if(!alive||locked||document.visibilityState!=="visible")return;
   controller?.abort();const c=new AbortController();controller=c;const rev=++version;
   void fetch("/native/office",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:eigenaar,action:"assignment_attention"}),signal:AbortSignal.any([c.signal,AbortSignal.timeout(6000)])}).then(async r=>{const d=r.ok?await r.json():null;if(alive&&!locked&&!c.signal.aborted&&rev===version)setState({owner:eigenaar,aandacht:leesBesluitAandacht(d)});}).catch(()=>{if(alive&&!locked&&!c.signal.aborted&&rev===version)setState({owner:eigenaar,aandacht:ONBEKEND});}).finally(()=>{if(controller===c)controller=null;});
  };
  const event=(e:Event)=>{
   const d=(e as CustomEvent).detail;if(!alive||locked||document.visibilityState!=="visible"||typeof d?.account!=="string"||norm(d.account)!==eigenaar||typeof d.available!=="boolean"||typeof d.awaiting!=="boolean")return;
   // A newer durable transition wins over an older in-flight snapshot.
   version++;controller?.abort();controller=null;setState({owner:eigenaar,aandacht:leesBesluitAandacht(d,eigenaar)});
  };
  const zicht=()=>{if(document.visibilityState==="visible")read();else clear();};
  setState({owner:eigenaar,aandacht:ONBEKEND});
  window.addEventListener("gskin:assignment-attention",event);document.addEventListener("visibilitychange",zicht);
  const lock=abonneerSchermLock(v=>{locked=v;if(v)clear();else read();});
  return()=>{alive=false;version++;controller?.abort();lock();window.removeEventListener("gskin:assignment-attention",event);document.removeEventListener("visibilitychange",zicht);};
 },[eigenaar,native]);
 return native&&state.owner===eigenaar?state.aandacht:ONBEKEND;
}
