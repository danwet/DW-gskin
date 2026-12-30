"use client";
import {bridgeExact} from './work-web-bridge-contract';
import {workBridgeRequest} from './work-web-bridge-client';
export type WebVoiceSessie={ready:Promise<string|undefined>;end:()=>void};
// Called only by an explicit, unmuted call gesture; never by status refresh.
// A late start cannot reopen a closed call: end the exact session after the
// start response, in addition to the immediate best-effort pagehide end.
export function beginWebVoiceSessie():WebVoiceSessie{
 const sessie=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');let ended=false,settled=false;
 const sluit=()=>{void workBridgeRequest({capability:'voice-session',action:'end',sessie},AbortSignal.timeout(8000),{keepalive:true,quiet:true}).catch(()=>{});};
 const ready=workBridgeRequest({capability:'voice-session',action:'start',sessie},AbortSignal.timeout(8000),{quiet:true}).then(v=>bridgeExact(v,['actief'])&&v.actief===true?sessie:undefined).catch(()=>undefined).then(id=>{settled=true;if(ended){sluit();return undefined;}return id;});
 return {ready,end(){if(ended)return;ended=true;sluit();if(settled)return;/* ready handler sends exact end again if start raced. */}};
}
