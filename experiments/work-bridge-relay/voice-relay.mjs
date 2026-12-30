import {authorized,tokensConfigured,boundedText,parseEnvelope,isJson,cleanPath,response,relayError} from './protocol.mjs';
export const VOICE_REGISTER='/voice/register',VOICE_WEB='/voice/web',VOICE_MAC='/voice/mac';
export const VOICE_PATHS=[VOICE_REGISTER,VOICE_WEB,VOICE_MAC];
export const VOICE_MAX=500_025,VOICE_CONTROL_MAX=2_073,VOICE_PCM_CLIENT=665;
const hex32=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const hex64=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const ticket=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v);
const exact=(v,ks)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const equal=(a,b)=>{if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;};
const hash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
export function voiceOffer(text){try{if(typeof text!=='string'||text.length>4096)return null;const v=JSON.parse(text);return exact(v,['type','sessie','envelope'])&&v.type==='voice_offer'&&hex32(v.sessie)&&parseEnvelope(JSON.stringify(v.envelope))?v:null;}catch{return null;}}
export async function voiceAuthorized(request,env){
 if(!tokensConfigured(env)||typeof env.VOICE_WEB_ORIGIN!=='string'||!/^https:\/\/[^/]+$/.test(env.VOICE_WEB_ORIGIN))return response(503);
 const path=cleanPath(request);if(!VOICE_PATHS.includes(path))return response(404);
 if(request.method!==(path===VOICE_REGISTER?'POST':'GET'))return response(405);
 if(path===VOICE_REGISTER){if(!await authorized(request,env.WORK_BRIDGE_RELAY_TOKEN))return response(401);if(!isJson(request))return response(415);}
 else {if(request.headers.get('upgrade')?.toLowerCase()!=='websocket')return response(426);if(path===VOICE_MAC){if(!await authorized(request,env.WORK_BRIDGE_MAC_TOKEN)||!hex32(request.headers.get('x-focus-voice-session')))return response(401);}else if(request.headers.get('origin')!==env.VOICE_WEB_ORIGIN)return response(403);}
 return null;
}
function bytes(raw){return raw instanceof ArrayBuffer?new Uint8Array(raw):ArrayBuffer.isView(raw)?new Uint8Array(raw.buffer,raw.byteOffset,raw.byteLength):null;}
export function voiceFrame(raw,dir,seq){const b=bytes(raw);if(!b||b.length<26||b.length>VOICE_MAX)return null;const t=b[0];if(t!==1&&t!==2)return null;if(t===1&&dir==='client'&&b.length!==VOICE_PCM_CLIENT)return null;if(t===1&&dir==='server'&&(b.length-25)%2!==0)return null;if(t===2&&b.length>VOICE_CONTROL_MAX)return null;if(new DataView(b.buffer,b.byteOffset,b.byteLength).getBigUint64(1)!==seq)return null;return b;}
const close=(s,code=1000,reason='ended')=>{try{s?.close(code,reason);}catch{}};
// One ephemeral owner call. Nothing is written to DO storage, only a one-use
// hash and opaque native auth envelope are held for <=30s. Runtime eviction
// closes stale call sockets rather than resuming or starting paid calls.
export class VoiceRelay {
 constructor(ctx,env,{mac,makePair=()=>new WebSocketPair(),makeUpgrade=client=>new Response(null,{status:101,webSocket:client}),now=Date.now}={}){
  this.ctx=ctx;this.env=env;this.mac=mac;this.makePair=makePair;this.makeUpgrade=makeUpgrade;this.now=now;this.pending=null;this.active=null;this.candidate=null;
  for(const tag of ['voice-web','voice-mac'])for(const s of ctx.getWebSockets(tag))close(s,1011,'reset');
 }
 async fetch(request){const denied=await voiceAuthorized(request,this.env);if(denied)return denied;const path=cleanPath(request);
  if(path===VOICE_REGISTER){if(!this.mac())return relayError('offline',503);if(this.active||this.pending)return relayError('busy',429);let v;try{v=JSON.parse(await boundedText(request,4096,AbortSignal.timeout(3000)));}catch{return response(400);}
   if(!exact(v,['sessie','ticketHash','expires','envelope'])||!hex32(v.sessie)||!hex64(v.ticketHash)||!Number.isSafeInteger(v.expires)||v.expires<=this.now()||v.expires>this.now()+30_000||!parseEnvelope(JSON.stringify(v.envelope)))return response(400);
   if(this.active||this.pending)return relayError('busy',429);if(!this.mac())return relayError('offline',503);const pending={...v,timer:null};pending.timer=setTimeout(()=>{if(this.pending===pending)this.dropPending();},Math.max(1,v.expires-this.now()));this.pending=pending;return response(200,{ok:true});
  }
  if(path===VOICE_WEB){if(!this.pending||this.pending.expires<=this.now()||this.active||this.candidate)return response(409);const pair=this.makePair(),s=pair[1];this.ctx.acceptWebSocket(s,['voice-web']);const c={socket:s,timer:null,checking:false};this.candidate=c;c.timer=setTimeout(()=>{if(this.candidate===c){this.candidate=null;close(s,1008,'auth required');}},4000);return this.makeUpgrade(pair[0]);}
  const a=this.active;if(!a||a.sessie!==request.headers.get('x-focus-voice-session')||a.mac||a.web.readyState!==1)return response(409);const pair=this.makePair();a.mac=pair[1];this.ctx.acceptWebSocket(a.mac,['voice-mac']);clearTimeout(a.connectTimer);return this.makeUpgrade(pair[0]);
 }
 dropPending(){const p=this.pending;this.pending=null;if(p)clearTimeout(p.timer);const c=this.candidate;this.candidate=null;if(c){clearTimeout(c.timer);close(c.socket,1008,'expired');}}
 isVoice(s){return this.candidate?.socket===s||this.active?.web===s||this.active?.mac===s||this.ctx.getWebSockets('voice-web').includes(s)||this.ctx.getWebSockets('voice-mac').includes(s);}
 async message(s,raw){
  const c=this.candidate;if(c?.socket===s){if(c.checking){this.closeCandidate(c);return;}c.checking=true;let v;try{if(typeof raw!=='string'||raw.length>256)throw Error();v=JSON.parse(raw);}catch{this.closeCandidate(c);return;}
   const p=this.pending;if(!p||p.expires<=this.now()||!exact(v,['type','sessie','ticket'])||v.type!=='auth'||v.sessie!==p.sessie||!ticket(v.ticket)){this.closeCandidate(c);return;}
   const digest=await hash(v.ticket);if(this.candidate!==c||this.pending!==p||p.expires<=this.now()||!equal(digest,p.ticketHash)){this.closeCandidate(c);return;}
   const dataMac=this.mac();if(!dataMac){this.dropPending();return;}this.pending=null;clearTimeout(p.timer);this.candidate=null;clearTimeout(c.timer);
   const a={sessie:p.sessie,web:s,mac:null,dataMac,seq:{client:0n,server:0n},rate:{client:{at:0,frames:0,bytes:0},server:{at:0,frames:0,bytes:0}},connectTimer:null,endTimer:null};this.active=a;
   a.connectTimer=setTimeout(()=>{if(this.active===a)this.end(1011,'Mac unavailable');},12_000);a.endTimer=setTimeout(()=>{if(this.active===a)this.end(1000,'time limit');},330_000);
   try{dataMac.send(JSON.stringify({type:'voice_offer',sessie:p.sessie,envelope:p.envelope}));}catch{this.end(1011,'Mac unavailable');}return;
  }
  const a=this.active;if(!a||s!==a.web&&s!==a.mac){close(s,1008,'unknown call');return;}const dir=s===a.web?'client':'server',peer=s===a.web?a.mac:a.web;
  const frame=voiceFrame(raw,dir,a.seq[dir]);if(!frame||!peer||peer.readyState!==1){this.end(1008,'invalid frame');return;}
  const rate=a.rate[dir],now=this.now();if(now-rate.at>=1000){rate.at=now;rate.frames=0;rate.bytes=0;}rate.frames++;rate.bytes+=frame.length;
  if(rate.frames>(dir==='client'?80:120)||rate.bytes>(dir==='client'?128_000:1_500_000)||(peer.bufferedAmount??0)>2_000_000){this.end(1008,'rate limit');return;}
  a.seq[dir]++;try{peer.send(frame);}catch{this.end(1011,'connection lost');}
 }
 closeCandidate(c){if(this.candidate===c){this.candidate=null;clearTimeout(c.timer);close(c.socket,1008,'auth rejected');}}
 socketClosed(s){if(this.candidate?.socket===s){clearTimeout(this.candidate.timer);this.candidate=null;}if(this.active&&(s===this.active.web||s===this.active.mac||s===this.active.dataMac))this.end(1000,'ended');}
 end(code,reason){const a=this.active;if(!a)return;this.active=null;clearTimeout(a.connectTimer);clearTimeout(a.endTimer);close(a.web,code,reason);close(a.mac,code,reason);}
}
