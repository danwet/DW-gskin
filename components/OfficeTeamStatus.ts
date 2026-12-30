"use client";
import {useEffect,useState} from "react";
import {abonneerSchermLock} from "@/lib/achtergrond-poll";
import type {OfficePerson,OfficePending,OfficeAssignment,OfficeRegisteredAssignment} from "./HermesOffice";
export type OfficeStatus={sam:boolean;profiles:OfficePerson[];sam_pending?:OfficePending|null;sam_last_assignment?:OfficeAssignment|null;pending_available?:boolean;register_available?:boolean;sam_registered_assignment?:OfficeRegisteredAssignment|null};
export function useOfficeTeamStatus(owner:string|undefined,open:boolean,interval=5000){
 const [state,setState]=useState<{owner:string;data:OfficeStatus|null;error:string}>({owner:"",data:null,error:""});
 useEffect(()=>{
  if(!owner||!open)return;
  let alive=true,locked=true,busy:AbortController|null=null,timer:number|undefined;
  const clear=()=>{window.clearTimeout(timer);busy?.abort();busy=null;};
  const load=()=>{
   if(!alive||locked||document.visibilityState!=="visible"||busy)return;
   const c=new AbortController();busy=c;const timeout=window.setTimeout(()=>c.abort(),6000);
   void fetch("/native/office",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:owner,action:"list",role:"",name:"",instruction:""}),signal:c.signal}).then(async r=>{
    if(!r.ok)throw Error("Kantoorstatus niet beschikbaar");const d=await r.json();
    if(typeof d?.sam!=="boolean"||!Array.isArray(d.profiles))throw Error("Kantoorstatus niet bevestigd");
    if(alive&&!c.signal.aborted&&!locked)setState({owner,data:d,error:""});
   }).catch(()=>{if(alive&&!c.signal.aborted&&!locked)setState({owner,data:null,error:"Kantoorstatus niet beschikbaar."});}).finally(()=>{
    window.clearTimeout(timeout);if(busy===c)busy=null;
    if(alive&&!locked&&document.visibilityState==="visible")timer=window.setTimeout(load,interval);
   });
  };
  setState({owner,data:null,error:""});
  const unlock=abonneerSchermLock(v=>{locked=v;if(v){clear();setState({owner,data:null,error:""});}else load();});
  const zicht=()=>{if(document.visibilityState==="visible")load();else clear();};document.addEventListener("visibilitychange",zicht);
  return()=>{alive=false;clear();unlock();document.removeEventListener("visibilitychange",zicht);};
 },[owner,open,interval]);
 return state.owner===owner&&open?state:{owner:"",data:null,error:""};
}
