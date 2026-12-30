"use client";
import {useEffect,useRef,useState} from 'react';
import {maakLijnbeweging,type LijnStatus,type Stemming} from '@/lib/briefing-lijnen';
import {useWorkBridgeStatus,workBridgeRequest} from '@/lib/work-web-bridge-client';
import {korteSamWebContext,leesSamWebAntwoord,openSamWebAudio,openSamWebMic,STILLE_METER,type SamWebBeurt,type SamWebAudio} from '@/lib/work-web-sam';

// Only the desktop web line game, never the existing native or mobile call
// route. A click reveals short inline controls; submitting is consent to send
// that question over the authenticated bridge to the owner's Mac.
export function WebSamLijnen({account,stemming}:{account:string;stemming:Stemming}){
 const status=useWorkBridgeStatus(account);
 const [open,setOpen]=useState(false),[vraag,setVraag]=useState(''),[antwoord,setAntwoord]=useState(''),[melding,setMelding]=useState('');
 const [fase,setFase]=useState<LijnStatus>('rust'),[geladen,setGeladen]=useState(false),[mute,setMute]=useState(true);
 const [micFase,setMicFase]=useState<'uit'|'wacht'|'opname'|'klaar'>('uit');
 const mic=useRef<{c:AbortController;rec:ReturnType<typeof openSamWebMic>|null}|null>(null),opname=useRef<SamWebAudio|null>(null);
 const svg=useRef<SVGSVGElement>(null),input=useRef<HTMLInputElement>(null);
 const beweging=useRef<Awaited<ReturnType<typeof maakLijnbeweging>>|null>(null);
 const poging=useRef<{c:AbortController;audio:ReturnType<typeof openSamWebAudio>}|null>(null),recent=useRef<SamWebBeurt[]>([]);
 const stop=()=>{const p=poging.current;poging.current=null;p?.c.abort();p?.audio?.stop();};
 const wisMic=()=>{const m=mic.current;mic.current=null;m?.c.abort();m?.rec?.cancel();opname.current=null;setMicFase('uit');};
 const wis=()=>{stop();wisMic();recent.current=[];setOpen(false);setVraag('');setAntwoord('');setMelding('');setFase('rust');setMute(true);};
 useEffect(()=>{
  setMute(true);
  const vertrek=()=>wis(),hidden=()=>{if(document.visibilityState!=='visible')vertrek();};
  document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',vertrek);
  return()=>{document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',vertrek);stop();const m=mic.current;mic.current=null;m?.c.abort();m?.rec?.cancel();opname.current=null;recent.current=[];};
 },[account]);
 useEffect(()=>{
  if(!svg.current)return;let weg=false;
  void maakLijnbeweging(svg.current,()=>poging.current?.audio?.meter()??STILLE_METER).then(a=>{if(weg){a.ruimOp();return;}beweging.current=a;setGeladen(true);}).catch(()=>{});
  return()=>{weg=true;beweging.current?.ruimOp();beweging.current=null;};
 },[]);
 useEffect(()=>{beweging.current?.beweeg(fase,stemming,fase==='denkt'||fase==='spreekt');},[fase,stemming,geladen]);
 const online=status.online&&status.capabilities.includes('hermes');
 const micOnline=online&&status.capabilities.includes('hermes-audio');
 useEffect(()=>{if(!micOnline&&mic.current){wisMic();setFase('rust');}},[micOnline]);
 const toggle=()=>{
  if(open){wis();return;}setOpen(true);setMelding('');
  if(!online)void status.refresh();
  else requestAnimationFrame(()=>input.current?.focus());
 };
 const vraagSam=async(spraak?:SamWebAudio)=>{
  const tekst=vraag.trim();if(!online||(!spraak&&(!tekst||tekst.length>2400))||(spraak&&!micOnline)||poging.current)return;
  if(micFase!=='uit'&&!spraak)return;
  const c=new AbortController();const audio=mute?null:openSamWebAudio();
  const p={c,audio};poging.current=p;setVraag('');setAntwoord('');setMelding('Sam denkt.');setFase('denkt');
  try{
   const recenteGesprek=korteSamWebContext(recent.current);
   const raw=await workBridgeRequest(spraak?{capability:'hermes-audio',audio:spraak,recenteGesprek}:{capability:'hermes',vraag:tekst,recenteGesprek},c.signal);
   if(c.signal.aborted||poging.current!==p)return;
   const r=leesSamWebAntwoord(raw);if(!r)throw new Error('Ongeldig antwoord');
   const gesteldeVraag=spraak?r.vraag:tekst;if(!gesteldeVraag)throw Error('Geen herkende vraag');
   recent.current=korteSamWebContext([...recent.current,{vraag:gesteldeVraag,antwoord:r.antwoord}]);setAntwoord(r.antwoord);
   if(audio&&r.audio){setFase('spreekt');setMelding('Sam spreekt.');const ok=await audio.play(r.audio,c.signal);if(poging.current!==p)return;setMelding(ok?'':'Het antwoord is hieronder te lezen; audio kon niet worden afgespeeld.');}
   else setMelding(mute?'':'Het antwoord is hieronder te lezen; lokale spraak is niet beschikbaar.');
  }catch{if(poging.current===p&&!c.signal.aborted){setMelding('Sam is niet bereikbaar via de privéverbinding. Probeer het opnieuw.');if(!spraak)setVraag(tekst);}}
  finally{if(poging.current===p){stop();setFase('rust');}}
 };
 const startMic=()=>{
  if(!micOnline||poging.current||mic.current)return;
  const c=new AbortController(),m:{c:AbortController;rec:ReturnType<typeof openSamWebMic>|null}={c,rec:null};mic.current=m;setMelding('');setMicFase('wacht');setFase('luistert');
  m.rec=openSamWebMic(c.signal,ready=>{if(mic.current===m)setMicFase(ready?'opname':'wacht');},audio=>{
   if(mic.current!==m)return;opname.current=audio;setMicFase(audio?'klaar':'uit');setFase('rust');if(!audio){wisMic();setMelding('Geen opname beschikbaar.');}
  },()=>{if(mic.current!==m)return;wisMic();setFase('rust');setMelding('Microfoontoegang niet beschikbaar. Je kunt je vraag typen.');});
 };
 const verstuurMic=()=>{
  const m=mic.current;if(!m||!micOnline)return;const audio=opname.current??m.rec?.finish();wisMic();setFase('rust');
  if(audio)void vraagSam(audio);else setMelding('Geen opname beschikbaar.');
 };
 const toggleMute=()=>{const m=!mute;setMute(m);poging.current?.audio?.mute(m);};
 const label=open?'Stop en sluit Sam':online?'Vraag Sam via je Mac':'Controleer of Sam via je Mac beschikbaar is';
 return <>
  <button type="button" className="gskin-briefing-spraak" data-lijnstatus={fase} aria-label={label} title={label} aria-expanded={open} onClick={toggle}>
   {!geladen&&<img src="/atelier-lijnen-rust.svg" alt="" aria-hidden="true"/>}
   <svg ref={svg} aria-hidden="true" viewBox="0 0 900 180" preserveAspectRatio="none" fill="none"/>
  </button>
  {open&&<form className="focus-web-sam-inline" onSubmit={e=>{e.preventDefault();void vraagSam();}}>
   {online?<div className="focus-web-sam-controls">
    <input ref={input} aria-label="Vraag aan Sam" value={vraag} onChange={e=>setVraag(e.target.value)} maxLength={2400} placeholder="Vraag Sam…" autoComplete="off" disabled={fase!=='rust'}/>
    <button type="submit" disabled={!vraag.trim()||fase!=='rust'||micFase!=='uit'}>Vraag</button>
    {micOnline&&(micFase==='uit'?<button type="button" disabled={fase!=='rust'} onClick={startMic} title="Maximaal vijftien seconden, herkenning op je Mac">Spreek vraag</button>:<><button type="button" disabled={micFase==='wacht'} onClick={verstuurMic}>Verstuur opname</button><button type="button" onClick={()=>{wisMic();setFase('rust');setMelding('Opname gestopt.');}}>Opname stoppen</button></>)}
    <button type="button" aria-pressed={mute} title={mute?'Geluid inschakelen':'Geluid dempen'} aria-label={mute?'Geluid inschakelen':'Geluid dempen'} onClick={toggleMute}>{mute?'Gedempt':'Geluid'}</button>
    {fase!=='rust'&&micFase==='uit'&&<button type="button" onClick={()=>{stop();setFase('rust');setMelding('Gestopt.');}}>Stop</button>}
   </div>:<div role="status">{status.checking?'Privéverbinding controleren…':'Sam op je Mac is niet bereikbaar.'} {!status.checking&&<button type="button" onClick={()=>void status.refresh()}>Opnieuw</button>}</div>}
   {micFase!=='uit'&&<p role="status">{micFase==='wacht'?'Microfoontoegang vragen…':micFase==='opname'?'Opname loopt, maximaal 15 seconden. Verstuur als je klaar bent.':'Opname klaar. Verstuur om je vraag te stellen.'}</p>}
   {melding&&<p role="status">{melding}</p>}
   {antwoord&&<p className="focus-web-sam-antwoord" aria-live="polite">{antwoord}</p>}
  </form>}
 </>;
}
