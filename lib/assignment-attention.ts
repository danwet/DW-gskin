"use client";
import {useEffect,useState} from "react";
import {abonneerSchermLock} from "./achtergrond-poll";
const norm=(s:string)=>s.trim().toLowerCase();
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
 const [state,setState]=useState<{owner:string;awaiting:boolean}>({owner:"",awaiting:false});
 useEffect(()=>{
  if(!native||!eigenaar)return;
  let alive=true,locked=true,version=0,controller:AbortController|null=null;
  const clear=()=>{version++;controller?.abort();controller=null;setState({owner:eigenaar,awaiting:false});};
  const read=()=>{
   if(!alive||locked||document.visibilityState!=="visible")return;
   controller?.abort();const c=new AbortController();controller=c;const rev=++version;
   void fetch("/native/office",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:eigenaar,action:"assignment_attention"}),signal:AbortSignal.any([c.signal,AbortSignal.timeout(6000)])}).then(async r=>{const d=r.ok?await r.json():null;if(alive&&!locked&&!c.signal.aborted&&rev===version)setState({owner:eigenaar,awaiting:wachtOpBesluit(d)});}).catch(()=>{if(alive&&!locked&&!c.signal.aborted&&rev===version)setState({owner:eigenaar,awaiting:false});}).finally(()=>{if(controller===c)controller=null;});
  };
  const event=(e:Event)=>{
   const d=(e as CustomEvent).detail;if(!alive||locked||document.visibilityState!=="visible"||typeof d?.account!=="string"||norm(d.account)!==eigenaar||typeof d.available!=="boolean"||typeof d.awaiting!=="boolean")return;
   // A newer durable transition wins over an older in-flight snapshot.
   version++;controller?.abort();controller=null;setState({owner:eigenaar,awaiting:wachtOpBesluit(d,eigenaar)});
  };
  const zicht=()=>{if(document.visibilityState==="visible")read();else clear();};
  setState({owner:eigenaar,awaiting:false});
  window.addEventListener("gskin:assignment-attention",event);document.addEventListener("visibilitychange",zicht);
  const lock=abonneerSchermLock(v=>{locked=v;if(v)clear();else read();});
  return()=>{alive=false;version++;controller?.abort();lock();window.removeEventListener("gskin:assignment-attention",event);document.removeEventListener("visibilitychange",zicht);};
 },[eigenaar,native]);
 return native&&state.owner===eigenaar&&state.awaiting;
}
