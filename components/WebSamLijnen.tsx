"use client";
import {useEffect,useRef,useState} from 'react';
import {Volume2} from 'lucide-react';
import {maakLijnbeweging,type LijnStatus,type Stemming} from '@/lib/briefing-lijnen';
import {useWorkBridgeStatus} from '@/lib/work-web-bridge-client';
import {useWebSamMute,leesWebSamMute,abonneerWebSamMute,zetWebSamMute} from '@/lib/work-web-sam-mute';
import {startSamWebGesprek,type SamWebGesprek} from '@/lib/work-web-sam-session';
import type {MobieleSamFase} from '@/lib/mobiele-sam';
import './WebSamLijnen.css';

const STIL={gemiddeld:-160,piek:-160};
const lijnFase:Record<MobieleSamFase,LijnStatus>={connecting:'denkt',listening:'luistert',thinking:'denkt',speaking:'spreekt',unlinked:'rust',ended:'rust',error:'rust'};
type Sessie={controller:AbortController;gesprek:SamWebGesprek|null};
// The same realtime voice-only lane as the mobile modal. No microphone or
// paid session from passive bridge status, top-bar unmute or page activation.
export function WebSamLijnen({account,stemming}:{account:string;stemming:Stemming}){
 const status=useWorkBridgeStatus(account); // existing shared status/pending cue
 const mute=useWebSamMute(account),gedempt=useRef(true);
 const [open,setOpen]=useState(false),[melding,setMelding]=useState(''),[fase,setFase]=useState<LijnStatus>('rust'),[geladen,setGeladen]=useState(false);
 const sessie=useRef<Sessie|null>(null),meter=useRef(STIL);
 const svg=useRef<SVGSVGElement>(null),beweging=useRef<Awaited<ReturnType<typeof maakLijnbeweging>>|null>(null);
 const stop=()=>{
  const s=sessie.current;sessie.current=null;s?.controller.abort();s?.gesprek?.stop();meter.current=STIL;setFase('rust');
 };
 const sluit=(resetMute=false,reden='')=>{stop();setOpen(false);setMelding(reden);if(resetMute){gedempt.current=true;zetWebSamMute(account,true);}};
 useEffect(()=>{
  gedempt.current=leesWebSamMute(account);
  const unsub=abonneerWebSamMute(()=>{
   const next=leesWebSamMute(account);if(next===gedempt.current)return;gedempt.current=next;
   if(next){stop();setOpen(false);setMelding('Sam is gedempt.');}
   // Unmuting via the header NEVER starts a conversation.
  });
  const vertrek=()=>sluit(true),hidden=()=>{if(document.visibilityState!=='visible')vertrek();};
  document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',vertrek);
  return()=>{unsub();document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',vertrek);
   const s=sessie.current;sessie.current=null;s?.controller.abort();s?.gesprek?.stop();meter.current=STIL;
  };
 },[account]);
 useEffect(()=>{
  if(!svg.current)return;let weg=false;
  void maakLijnbeweging(svg.current,()=>meter.current).then(a=>{if(weg){a.ruimOp();return;}beweging.current=a;setGeladen(true);}).catch(()=>{});
  return()=>{weg=true;beweging.current?.ruimOp();beweging.current=null;};
 },[]);
 useEffect(()=>{beweging.current?.beweeg(fase,stemming,fase==='denkt'||fase==='spreekt'||fase==='luistert');},[fase,stemming,geladen]);
 const begin=()=>{
  if(gedempt.current||sessie.current||!account||document.visibilityState!=='visible')return;
  const controller=new AbortController(),s:Sessie={controller,gesprek:null};sessie.current=s;setOpen(true);setMelding('');
  s.gesprek=startSamWebGesprek(account,controller.signal,(state,message)=>{
   if(sessie.current!==s)return;setFase(lijnFase[state]);setMelding(message??(state==='connecting'?'Verbinding maken…':state==='ended'?'Gesprek beëindigd.':''));
   if(state==='ended'||state==='error'){sessie.current=null;s.gesprek?.stop();meter.current=STIL;setOpen(state==='error');}
  },(gemiddeld,piek)=>{if(sessie.current===s)meter.current={gemiddeld,piek};});
 };
 const openGesprek=()=>{
  if(sessie.current||open){sluit();return;}
  if(gedempt.current){setOpen(true);setMelding('Sam is gedempt. Zet geluid aan om te bellen.');return;}
  begin();
 };
 const zetGeluid=()=>{if(!open||!gedempt.current)return;zetWebSamMute(account,false);gedempt.current=leesWebSamMute(account);if(!gedempt.current)begin();};
 const label=sessie.current?'Stop gesprek met Sam':open?'Sluit Sams bediening':mute?'Open Sam · geluid is gedempt':'Start spraakgesprek met Sam';
 const beschikbaar=status.online&&status.capabilities.includes('phonic-live');
 return <>
  <button type="button" className="gskin-briefing-spraak" data-lijnstatus={fase} aria-label={label} title={label} aria-expanded={open} onClick={openGesprek}>
   {!geladen&&<img src="/atelier-lijnen-rust.svg" alt="" aria-hidden="true"/>}
   <svg ref={svg} aria-hidden="true" viewBox="0 0 900 180" preserveAspectRatio="none" fill="none"/>
  </button>
  {open&&<div className="focus-web-sam-inline focus-web-sam-voice">
   {mute?<div className="focus-web-sam-controls"><button type="button" onClick={zetGeluid}><Volume2 size={13} aria-hidden="true"/> Geluid aan</button></div>:!sessie.current&&fase==='rust'?<div className="focus-web-sam-controls">
     <button type="button" onClick={begin}>Opnieuw bellen</button>
     {!beschikbaar&&<button type="button" onClick={()=>void status.refresh()}>Controleer Mac</button>}
   </div>:null}
   {melding&&<p role="status">{melding}</p>}
  </div>}
  {!open&&melding&&<span className="sr-only" role="status">{melding}</span>}
 </>;
}
