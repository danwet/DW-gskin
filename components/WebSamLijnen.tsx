"use client";
import {useEffect,useRef,useState} from 'react';
import {Volume2,Mic,Keyboard} from 'lucide-react';
import {maakLijnbeweging,type LijnStatus,type Stemming} from '@/lib/briefing-lijnen';
import {useWorkBridgeStatus,workBridgeRequest,WorkBridgeRequestError} from '@/lib/work-web-bridge-client';
import {korteSamWebContext,leesSamWebAntwoord,openSamWebAudio,openSamWebMic,STILLE_METER,toonSamWebVerkeer,type SamWebBeurt,type SamWebAudio} from '@/lib/work-web-sam';
import {useWebSamMute,leesWebSamMute,abonneerWebSamMute,zetWebSamMute} from '@/lib/work-web-sam-mute';
import {beginWebVoiceSessie,type WebVoiceSessie} from '@/lib/work-web-voice-session';
import './WebSamLijnen.css';

type Sessie={audio:ReturnType<typeof openSamWebAudio>;warm:WebVoiceSessie|null};
type Mic={c:AbortController;rec:ReturnType<typeof openSamWebMic>|null};
function foutTekst(e:unknown){
 if(e instanceof WorkBridgeRequestError)switch(e.reden){
  case 'busy':return 'Sam op je Mac is nog met een andere opdracht bezig. Probeer het straks opnieuw.';
  case 'timeout':return 'De lokale verwerking duurde te lang. Probeer het opnieuw.';
  case 'forbidden':return 'Je Focus-sessie is niet beschikbaar. Meld je opnieuw aan.';
  case 'unavailable':return 'Sam kon de lokale verwerking niet afronden. Probeer het opnieuw.';
  case 'offline':return 'De privéverbinding met je Mac is niet beschikbaar.';
  case 'invalid':return 'De Mac gaf geen geldig antwoord.';
 }
 return 'Sam is niet bereikbaar via de privéverbinding. Probeer het opnieuw.';
}

// Voice first, not a chat form. This is a bounded local turn conversation
// over the authenticated Work Bridge, not a realtime/paid Phonic connection.
// No microphone or speaker use until the owner explicitly unmutes and opens.
export function WebSamLijnen({account,stemming}:{account:string;stemming:Stemming}){
 const status=useWorkBridgeStatus(account);
 const online=status.online&&status.capabilities.includes('hermes');
 const micOnline=online&&status.capabilities.includes('hermes-audio');
 const audioOnline=online&&status.capabilities.includes('audio');
 const warmOnline=online&&status.capabilities.includes('voice-session');
 const beschikbaar=useRef({online,micOnline,audioOnline,warmOnline});beschikbaar.current={online,micOnline,audioOnline,warmOnline};
 const [open,setOpen]=useState(false),[tekstmodus,setTekstmodus]=useState(false);
 const mute=useWebSamMute(account);
 const gedempt=useRef(true);
 const [vraag,setVraag]=useState(''),[antwoord,setAntwoord]=useState(''),[toonAntwoord,setToonAntwoord]=useState(false),[melding,setMelding]=useState('');
 const [fase,setFase]=useState<LijnStatus>('rust'),[geladen,setGeladen]=useState(false),[wachtSec,setWachtSec]=useState(0);
 const [micFase,setMicFase]=useState<'uit'|'wacht'|'opname'>('uit');
 const sessie=useRef<Sessie|null>(null),mic=useRef<Mic|null>(null),poging=useRef<{c:AbortController}|null>(null),recent=useRef<SamWebBeurt[]>([]);
 const tijd=useRef<ReturnType<typeof setTimeout>|null>(null);
 const svg=useRef<SVGSVGElement>(null),input=useRef<HTMLInputElement>(null);
 const beweging=useRef<Awaited<ReturnType<typeof maakLijnbeweging>>|null>(null);
 const stopMic=()=>{const m=mic.current;mic.current=null;m?.c.abort();m?.rec?.cancel();setMicFase('uit');};
 const stopPoging=()=>{const p=poging.current;poging.current=null;p?.c.abort();};
 const sluit=(resetMute=false,reden='')=>{
  const s=sessie.current;sessie.current=null;if(tijd.current){clearTimeout(tijd.current);tijd.current=null;}stopMic();stopPoging();s?.warm?.end();s?.audio?.stop();
  recent.current=[];setOpen(false);setTekstmodus(false);setVraag('');setAntwoord('');setToonAntwoord(false);setFase('rust');setMelding(reden);
  if(resetMute){gedempt.current=true;zetWebSamMute(account,true);}
 };
 useEffect(()=>{
  gedempt.current=leesWebSamMute(account);
  const unsub=abonneerWebSamMute(()=>{const next=leesWebSamMute(account);if(next===gedempt.current)return;gedempt.current=next;if(next){const s=sessie.current;if(s){stopMic();stopPoging();if(tijd.current){clearTimeout(tijd.current);tijd.current=null;}s.warm?.end();s.warm=null;s.audio?.stop();s.audio=null;setFase('rust');setMelding('Sam is gedempt.');}}});
  const vertrek=()=>sluit(true),hidden=()=>{if(document.visibilityState!=='visible')vertrek();};
  document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',vertrek);
  return()=>{unsub();document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',vertrek);
   const s=sessie.current;sessie.current=null;s?.warm?.end();s?.audio?.stop();const m=mic.current;mic.current=null;m?.c.abort();m?.rec?.cancel();const p=poging.current;poging.current=null;p?.c.abort();recent.current=[];if(tijd.current)clearTimeout(tijd.current);
  };
 },[account]);
 useEffect(()=>{
  if(!svg.current)return;let weg=false;
  void maakLijnbeweging(svg.current,()=>sessie.current?.audio?.meter()??STILLE_METER).then(a=>{if(weg){a.ruimOp();return;}beweging.current=a;setGeladen(true);}).catch(()=>{});
  return()=>{weg=true;beweging.current?.ruimOp();beweging.current=null;};
 },[]);
 useEffect(()=>{beweging.current?.beweeg(fase,stemming,fase==='denkt'||fase==='spreekt'||fase==='luistert');},[fase,stemming,geladen]);
 useEffect(()=>{
  setWachtSec(0);if(fase!=='denkt')return;
  const start=Date.now(),timer=window.setInterval(()=>setWachtSec(Math.floor((Date.now()-start)/1000)),1000);
  return()=>window.clearInterval(timer);
 },[fase]);
 useEffect(()=>{
  if(online&&micOnline)return;
  if(mic.current){stopMic();setFase('rust');setMelding('Microfoontoegang via je Mac is niet beschikbaar.');}
  // A transient bridge-status error is not proof that a pending local turn
  // has failed; the actual request will return its own bounded error.
 },[online,micOnline]);
 const maakAudio=(s:Sessie)=>{
  // Unlock actual playback within the explicit user gesture and retain it
  // across turns. Never create it automatically while muted.
  if(!gedempt.current&&beschikbaar.current.audioOnline&&!s.audio)s.audio=openSamWebAudio();
 };
 const startLuisteren=(s:Sessie)=>{
  if(sessie.current!==s||gedempt.current||!beschikbaar.current.online||!beschikbaar.current.micOnline||poging.current||mic.current||document.visibilityState!=='visible')return;
  if(beschikbaar.current.warmOnline&&!s.warm)s.warm=beginWebVoiceSessie();
  const c=new AbortController(),m:Mic={c,rec:null};mic.current=m;
  setTekstmodus(false);setToonAntwoord(false);setMelding('Microfoontoegang vragen…');setMicFase('wacht');setFase('luistert');
  m.rec=openSamWebMic(c.signal,ready=>{if(mic.current===m){setMicFase(ready?'opname':'wacht');setMelding(ready?'Sam luistert. Een korte stilte verstuurt je vraag naar je Mac.':'Microfoontoegang vragen…');}},audio=>{
   if(mic.current!==m||sessie.current!==s)return;stopMic();
   if(audio&&!gedempt.current)void vraagSam(s,audio);
   else sluit(false,'Geen vraag gehoord. Gesprek gesloten.');
  },()=>{if(mic.current===m&&sessie.current===s){stopMic();setFase('rust');setMelding('Microfoon niet beschikbaar. Je kunt opnieuw luisteren of typen.');}}, {autoTurn:true});
 };
 const vraagSam=async(s:Sessie,spraak?:SamWebAudio)=>{
  const tekst=vraag.trim();if(sessie.current!==s||!beschikbaar.current.online||(!spraak&&(!tekst||tekst.length>2400))||(spraak&&(!beschikbaar.current.micOnline||gedempt.current))||poging.current)return;
  stopMic();if(!spraak)maakAudio(s);
  const c=new AbortController(),p={c};poging.current=p;
  setVraag('');setAntwoord('');setToonAntwoord(false);setMelding('Sam verwerkt je vraag op je Mac.');setFase('denkt');
  let opnieuw=false;
  try{
   const recenteGesprek=korteSamWebContext(recent.current);
   const wilAudio=!gedempt.current&&!!s.audio&&beschikbaar.current.audioOnline;
   const sessieId=wilAudio?await s.warm?.ready:undefined;if(c.signal.aborted||poging.current!==p||sessie.current!==s)return;
   const raw=await workBridgeRequest(spraak?{capability:'hermes-audio',audio:spraak,recenteGesprek,spraak:wilAudio,...(sessieId?{sessie:sessieId}:{})}:{capability:'hermes',vraag:tekst,recenteGesprek,spraak:wilAudio,...(sessieId?{sessie:sessieId}:{})},c.signal);
   if(c.signal.aborted||poging.current!==p||sessie.current!==s)return;
   const r=leesSamWebAntwoord(raw);if(!r)throw new Error('Ongeldig antwoord');
   const gesteldeVraag=spraak?r.vraag:tekst;if(!gesteldeVraag)throw Error('Geen herkende vraag');
   recent.current=korteSamWebContext([...recent.current,{vraag:gesteldeVraag,antwoord:r.antwoord}]);setAntwoord(r.antwoord);
   // Only the validated returned hint is applied, in this browser window.
   // Nothing can trigger a physical map or speaking action on the Mac.
   if(r.kaart)await toonSamWebVerkeer(r.kaart,c.signal);
   if(c.signal.aborted||poging.current!==p||sessie.current!==s)return;
   if(wilAudio&&s.audio&&r.audio&&!gedempt.current){
    setFase('spreekt');setMelding('Sam spreekt.');
    const ok=await s.audio.play(r.audio,c.signal);
    if(poging.current!==p||sessie.current!==s)return;
    if(ok&&spraak){opnieuw=true;setMelding('');}
    else if(ok){setToonAntwoord(true);setMelding('');}
    else{setToonAntwoord(true);setMelding('Het antwoord staat hieronder; afspelen lukte niet.');}
   }else{setToonAntwoord(true);setMelding(wilAudio?'Sam antwoordde, maar de lokale spraak is niet beschikbaar.':'Sam antwoordde.');}
  }catch(e){if(poging.current===p&&!c.signal.aborted&&sessie.current===s){setMelding(foutTekst(e));if(!spraak)setVraag(tekst);}}
  finally{
   if(poging.current===p&&sessie.current===s){poging.current=null;setFase('rust');if(opnieuw&&!gedempt.current){tijd.current=setTimeout(()=>{if(sessie.current===s)startLuisteren(s);},250);}}
  }
 };
 const openGesprek=()=>{
  if(sessie.current){sluit();return;}
  const s:Sessie={audio:null,warm:null};sessie.current=s;setOpen(true);setTekstmodus(false);setToonAntwoord(false);setMelding('');
  if(!online){void status.refresh();return;}
  if(gedempt.current){setMelding('Sam is gedempt. Zet geluid aan om te luisteren.');return;}
  maakAudio(s);
  if(micOnline)startLuisteren(s);else setMelding('Microfoon via je Mac niet beschikbaar. Je kunt een vraag typen.');
 };
 const zetGeluid=()=>{
  const volgende=!gedempt.current;zetWebSamMute(account,volgende);
  const s=sessie.current;if(!s)return;
  if(volgende){stopMic();stopPoging();s.warm?.end();s.warm=null;s.audio?.stop();s.audio=null;setFase('rust');setMelding('Sam is gedempt.');}
  else if(beschikbaar.current.online){maakAudio(s);if(beschikbaar.current.micOnline)startLuisteren(s);else setMelding('Microfoon via je Mac niet beschikbaar. Je kunt een vraag typen.');}
 };
 const typ=()=>{stopMic();setFase('rust');setTekstmodus(true);setMelding('');requestAnimationFrame(()=>input.current?.focus());};
 const luister=()=>{const s=sessie.current;if(s&&!gedempt.current){maakAudio(s);startLuisteren(s);}};
 const label=open?'Stop gesprek met Sam':online?(mute?'Open Sam · geluid is gedempt':'Start spraakgesprek met Sam'):'Controleer of Sam via je Mac beschikbaar is';
 return <>
  <button type="button" className="gskin-briefing-spraak" data-lijnstatus={fase} aria-label={label} title={label} aria-expanded={open} onClick={openGesprek}>
   {!geladen&&<img src="/atelier-lijnen-rust.svg" alt="" aria-hidden="true"/>}
   <svg ref={svg} aria-hidden="true" viewBox="0 0 900 180" preserveAspectRatio="none" fill="none"/>
  </button>
  {open&&<div className="focus-web-sam-inline focus-web-sam-voice">
   {!online?<div className="focus-web-sam-controls" role="status">{status.checking?'Privéverbinding controleren…':'Sam op je Mac is niet bereikbaar.'} {!status.checking&&<button type="button" onClick={()=>void status.refresh()}>Opnieuw</button>}</div>:<>
    <div className="focus-web-sam-controls">
     {mute&&!tekstmodus?<button type="button" onClick={zetGeluid}><Volume2 size={13} aria-hidden="true"/> Geluid aan</button>:null}
     {fase==='rust'&&!mute&&micOnline&&!tekstmodus&&<button type="button" onClick={luister}><Mic size={13} aria-hidden="true"/> Luister opnieuw</button>}
     {(fase==='rust'||fase==='luistert')&&!tekstmodus&&<button type="button" onClick={typ}><Keyboard size={13} aria-hidden="true"/> Typ een vraag</button>}
     {tekstmodus&&fase==='rust'&&!mute&&micOnline&&<button type="button" onClick={luister}><Mic size={13} aria-hidden="true"/> Praat met Sam</button>}
    </div>
    {tekstmodus&&<form className="focus-web-sam-controls" onSubmit={e=>{e.preventDefault();const s=sessie.current;if(s)void vraagSam(s);}}>
     <input ref={input} aria-label="Vraag aan Sam" value={vraag} onChange={e=>setVraag(e.target.value)} maxLength={2400} placeholder="Vraag Sam…" autoComplete="off" disabled={fase!=='rust'}/>
     <button type="submit" disabled={!vraag.trim()||fase!=='rust'}>Vraag</button>
    </form>}
   </>}
   {melding&&<p role="status">{melding}{fase==='denkt'&&wachtSec>=8?<span className="focus-web-sam-elapsed"> · {wachtSec}s</span>:null}</p>}
   {fase==='denkt'&&<small>Dit wordt lokaal verwerkt; de lijn stopt bij nogmaals klikken.</small>}
   {fase==='luistert'&&micFase==='wacht'&&<small>De microfoon blijft alleen open tijdens het luisteren.</small>}
   {toonAntwoord&&antwoord&&<p className="focus-web-sam-antwoord" aria-live="polite">{antwoord}</p>}
  </div>}
  {!open&&melding&&<span className="sr-only" role="status">{melding}</span>}
 </>;
}
