"use client";
import {readWorkBridgeStatus} from './work-web-bridge-contract';
import {workBridgeRequest,WorkBridgeRequestError} from './work-web-bridge-client';
import {beginWebVoiceSessie,type WebVoiceSessie} from './work-web-voice-session';
import {openSamWebAudio,openSamWebMic,leesSamWebAntwoord,korteSamWebContext,STILLE_METER,type SamWebBeurt,type SamWebAudio} from './work-web-sam';
import type {SamGesprek,MobieleSamFase} from './mobiele-sam';
type AudioSessionLike={type:string};
const audioSession=()=> (navigator as Navigator&{audioSession?:AudioSessionLike}).audioSession;
export const ondersteuntSamLuidspreker=()=>typeof navigator!=='undefined'&&typeof audioSession()?.type==='string';
export type SamWebGesprek=SamGesprek&{speaker:(value:boolean)=>boolean};
// Public and PWA only. The existing private native call route is untouched.
// Same credentialed, fixed capability request and turn primitives as desktop web.
export function startSamWebGesprek(owner:string,signal:AbortSignal,onFase:(fase:MobieleSamFase,message?:string)=>void,onMeter:(rms:number,peak:number)=>void):SamWebGesprek{
 const c=new AbortController();let warm:WebVoiceSessie|null=null,speaker=false,muted=false,closed=false,ready=false,busy=false,recent:SamWebBeurt[]=[],mic:ReturnType<typeof openSamWebMic>|null=null,raf=0,timer:ReturnType<typeof setTimeout>|undefined;
 // The web Audio Session API requests a mode; it is not a hardware route switch.
 // iOS may choose an earpiece, built-in speaker or connected audio device.
 const session=audioSession(),original=session?.type;let applied:string|undefined,playing=false;
 const mode=(type:string)=>{if(!session)return false;try{session.type=type;if(session.type!==type)return false;applied=type;return true;}catch{return false;}};
 const restore=()=>{if(session&&original&&session.type===applied){try{session.type=original;}catch{}}};
 // Unlock on the explicit call-button gesture, not a background status event.
 const audio=owner.trim()&&!signal.aborted?openSamWebAudio():null;
 const stopMic=()=>{mic?.cancel();mic=null;};
 const stop=()=>{if(closed)return;closed=true;c.abort();warm?.end();warm=null;stopMic();audio?.stop();restore();clearTimeout(timer);cancelAnimationFrame(raf);signal.removeEventListener('abort',stop);onMeter(STILLE_METER.gemiddeld,STILLE_METER.piek);recent=[];};
 const fail=(message:string)=>{if(closed)return;stop();onFase('error',message);};
 const end=()=>{if(closed)return;stop();onFase('ended');};
 const watch=()=>{if(closed)return;const m=audio?.meter()??STILLE_METER;onMeter(m.gemiddeld,m.piek);raf=requestAnimationFrame(watch);};
 const listen=()=>{if(closed||muted||!ready||busy||mic||document.visibilityState!=='visible')return;
  mode('play-and-record');
  mic=openSamWebMic(c.signal,r=>{if(!closed)onFase(r?'listening':'connecting',r?'':'Microfoontoegang vragen…');},recorded=>{mic=null;if(closed||muted)return;if(!recorded){end();return;}void send(recorded);},()=>{mic=null;if(!closed&&!muted)fail('Microfoon niet beschikbaar. Controleer je toestemming en probeer opnieuw.');},{autoTurn:true});
 };
 const send=async(recorded:SamWebAudio)=>{if(closed||busy)return;busy=true;onFase('thinking');
  try{const sessie=await warm?.ready;if(closed)return;const r=leesSamWebAntwoord(await workBridgeRequest({capability:'hermes-audio',audio:recorded,recenteGesprek:korteSamWebContext(recent),spraak:true,...(sessie?{sessie}:{})},c.signal));if(closed)return;if(!r?.vraag)throw Error('Ongeldig antwoord');recent=korteSamWebContext([...recent,{vraag:r.vraag,antwoord:r.antwoord}]);
   if(!audio||!r.audio){fail(r.antwoord+' — Spraak niet beschikbaar.');return;}playing=true;mode(speaker?'playback':'play-and-record');onFase('speaking');const played=await audio.play(r.audio,c.signal);playing=false;if(closed)return;if(!played){fail(r.antwoord+' — Afspelen lukte niet.');return;}
   busy=false;if(muted){onFase('listening','Microfoon gedempt.');return;}timer=setTimeout(listen,250);
  }catch(e){if(closed)return;fail(e instanceof WorkBridgeRequestError&&e.reden==='forbidden'?'Meld je opnieuw aan bij Focus.':e instanceof WorkBridgeRequestError&&e.reden==='timeout'?'Lokale verwerking duurde te lang. Probeer opnieuw.':e instanceof WorkBridgeRequestError&&e.reden==='unavailable'?'Spraakherkenning of verwerking op je Mac lukte niet. Probeer opnieuw.':'Je Mac kon deze vraag niet beantwoorden. Probeer opnieuw.');}
 };
 signal.addEventListener('abort',stop,{once:true});
 if(!owner.trim()||signal.aborted){stop();onFase('error','Meld je eerst aan bij Focus.');return {stop,mute:()=>{},speaker:()=>false};}
 watch();onFase('connecting');
 void workBridgeRequest({capability:'status'},AbortSignal.any([c.signal,AbortSignal.timeout(8000)])).then(raw=>{if(closed)return;const s=readWorkBridgeStatus(raw);if(!s?.online||!s.capabilities.includes('hermes-audio')||!s.capabilities.includes('audio')||!audio){fail('Spraak via je Mac is niet beschikbaar.');return;}ready=true;if(s.capabilities.includes('voice-session'))warm=beginWebVoiceSessie();listen();}).catch(e=>{if(!closed)fail(e instanceof WorkBridgeRequestError&&e.reden==='forbidden'?'Meld je opnieuw aan bij Focus.':'Je Mac is niet bereikbaar via de privéverbinding.');});
 return {stop,speaker(next){if(closed||!session)return false;speaker=next;return playing?mode(next?'playback':'play-and-record'):true;},mute(next){if(closed||muted===next)return;muted=next;if(next){stopMic();clearTimeout(timer);if(!busy)onFase('listening','Microfoon gedempt.');}else if(!busy)listen();}};
}
