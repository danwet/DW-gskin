"use client";
import type {SamGesprek,MobieleSamFase} from './mobiele-sam';
import {leesPhonicLiveTicket,phonicLiveCipher,phonicLiveKey,type PhonicLivePacket} from './work-web-phonic-crypto';
// Only fixed authenticated native codes are surfaced; never display raw provider text.
export function phonicLiveErrorMessage(cause:unknown):string {
 switch(cause){
  case 'provider_rejected': return 'Phonic heeft de verbinding geweigerd. Controleer je stem en Phonic-instellingen op de Mac.';
  case 'provider_timeout': return 'Phonic reageert niet op tijd.';
  case 'transport': return 'De verbinding met Phonic is onderbroken.';
  case 'audio_overflow': return 'De audioverbinding loopt achter.';
  case 'send_queue_full': return 'De spraakbuffer op je Mac loopt achter.';
  case 'budget_limit': return 'Je ingestelde Phonic-maandlimiet is bereikt.';
  case 'local_busy': return 'Sam is op je Mac al in gesprek.';
  case 'revoked': return 'Toegang tot Phonic via web en mobiel is ingetrokken.';
  case 'lock_changed': return 'De vergrendelstatus van de Mac is gewijzigd.';
  case 'config_disabled': return 'Phonic staat uit of is niet beschikbaar op je Mac.';
  case 'local_error': return 'De spraakverbinding op je Mac is onderbroken.';
  default: return 'Sam kon de spraakverbinding niet openen of behouden.';
 }
}
type AudioSessionLike={type:string};
const audioSession=()=> (navigator as Navigator&{audioSession?:AudioSessionLike}).audioSession;
export const ondersteuntSamLuidspreker=()=>typeof navigator!=='undefined'&&typeof audioSession()?.type==='string';
export type SamWebGesprek=SamGesprek&{speaker:(value:boolean)=>boolean};
const NOOP:SamWebGesprek={stop(){},mute(){},speaker(){return false;}};
const STIL={gemiddeld:-160,piek:-160};
// User-initiated realtime connection to the same Mac Phonic route. The
// private Tailscale variant remains in mobiele-sam.ts. No Whisper/Chatterbox,
// turn recordings, public Phonic key, persistence or automatic retries.
export function startSamWebGesprek(owner:string,signal:AbortSignal,onFase:(fase:MobieleSamFase,message?:string)=>void,onMeter:(rms:number,peak:number)=>void):SamWebGesprek{
 if(!owner.trim()||signal.aborted){onFase('error','Meld je eerst aan bij Focus.');return NOOP;}
 if(!navigator.mediaDevices?.getUserMedia||!window.AudioContext||!crypto.subtle){onFase('error','Microfoon of veilige spraakverbinding is niet beschikbaar.');return NOOP;}
 let audio:AudioContext;try{audio=new AudioContext()}catch{onFase('error','Audio kon niet starten.');return NOOP;}
 const speakerGain=audio.createGain(),meter=audio.createAnalyser();speakerGain.connect(meter);meter.connect(audio.destination);meter.fftSize=256;
 const session=audioSession(),original=session?.type;let applied:string|undefined;
 // Keep full-duplex audio. Do not select playback-only mode just to simulate
 // a hardware speaker switch; iOS/browser chooses the physical output.
 if(session)try{session.type='play-and-record';if(session.type==='play-and-record')applied=session.type;}catch{}
 const resume=audio.resume(); // must happen directly on the user tap
 const c=new AbortController();let closed=false,ended=false,muted=false,authorized=false,started=false,ready=false;
 let socket:WebSocket|null=null,cipher:ReturnType<typeof phonicLiveCipher>|null=null,stream:MediaStream|null=null,worklet:AudioWorkletNode|null=null;
 let sendChain=Promise.resolve(),receiveChain=Promise.resolve(),sendPending=0,receivePending=0;
 let next=0,raf=0,finishTimer=0,connectTimer=0;let nextPhase:MobieleSamFase='listening';const sources=new Set<AudioBufferSourceNode>();let researchReceipt:string|undefined;let heardAudio=false;
 const clearPlayback=()=>{researchReceipt=undefined;heardAudio=false;for(const s of sources)try{s.stop();s.disconnect()}catch{}sources.clear();next=0;onMeter(-160,-160);};
 const stopMic=()=>{ready=false;worklet?.port.postMessage({type:'active',value:false});worklet?.disconnect();worklet=null;stream?.getTracks().forEach(t=>t.stop());stream=null;};
 const closeSocket=()=>{try{socket?.close()}catch{}socket=null;cipher=null;};
 const stop=()=>{
  if(closed)return;closed=true;c.abort();stopMic();clearPlayback();clearTimeout(connectTimer);clearTimeout(finishTimer);cancelAnimationFrame(raf);
  signal.removeEventListener('abort',stop);window.removeEventListener('pagehide',stop);document.removeEventListener('visibilitychange',hidden);
  if(session&&original&&session.type===applied)try{session.type=original}catch{}
  void audio.close().catch(()=>{});
  // Closing the lane is itself an immediate cancellation at the Mac; send
  // an encrypted stop if already authorized, with an absolute short bound.
  const ws=socket,codec=cipher;
  if(ws?.readyState===WebSocket.OPEN&&codec&&authorized&&sendPending===0){
   const cutoff=window.setTimeout(closeSocket,150);
   void sendChain.then(()=>codec.seal({type:2,control:{type:'stop'}})).then(frame=>{if(socket===ws&&ws.readyState===WebSocket.OPEN)ws.send(frame);}).catch(()=>{}).finally(()=>{clearTimeout(cutoff);closeSocket();});
  }else closeSocket();
 };
 const fail=(message:string)=>{if(closed)return;stop();onFase('error',message);};
 const hidden=()=>{if(document.visibilityState!=='visible')stop();};
 signal.addEventListener('abort',stop,{once:true});window.addEventListener('pagehide',stop);document.addEventListener('visibilitychange',hidden);
 if(signal.aborted||document.visibilityState!=='visible'){void resume.catch(()=>{});stop();return NOOP;}
 onFase('connecting');
 connectTimer=window.setTimeout(()=>fail('Sam reageert niet. Probeer opnieuw.'),30000);
 const buffer=new Float32Array(meter.fftSize);
 const measure=()=>{if(closed)return;meter.getFloatTimeDomainData(buffer);let sum=0,peak=0;for(const x of buffer){sum+=x*x;peak=Math.max(peak,Math.abs(x));}onMeter(20*Math.log10(Math.max(1e-8,Math.sqrt(sum/buffer.length))),20*Math.log10(Math.max(1e-8,peak)));raf=requestAnimationFrame(measure);};raf=requestAnimationFrame(measure);
 const enqueue=(packet:PhonicLivePacket)=>{
  if(closed||!socket||!cipher)return;
  if(sendPending>=25||socket.bufferedAmount>640*50){fail('De spraakverbinding is te traag.');return;}
  sendPending++;
  // Encode strictly in capture order. No new PCM leaves after hangup. A
  // frame already captured before the microphone mute may finish encryption.
  sendChain=sendChain.then(async()=>{
   if(closed||!cipher||!socket||socket.readyState!==WebSocket.OPEN||packet.type===1&&(!ready||muted))return;
   const bytes=await cipher.seal(packet);if(!closed&&socket?.readyState===WebSocket.OPEN)socket.send(bytes);
  }).catch(()=>fail('De beveiligde spraakverbinding is onderbroken.')).finally(()=>{sendPending--;});
 };
 const confirmResearchPlayback=()=>{if(!closed&&researchReceipt&&heardAudio&&!sources.size&&audio.state==='running'&&document.visibilityState==='visible'){const token=researchReceipt;researchReceipt=undefined;heardAudio=false;enqueue({type:2,control:{type:'feedback',token}});}};
 const play=(data:ArrayBuffer)=>{
  if(closed||ended||!started||!data.byteLength||data.byteLength%2||data.byteLength>500000)return;
  const pcm=new DataView(data),b=audio.createBuffer(1,data.byteLength/2,24000),out=b.getChannelData(0);
  for(let i=0;i<out.length;i++)out[i]=pcm.getInt16(i*2,true)/32768;
  // Match the native initial 140ms jitter buffer only on a fresh/drained timeline.
  const at=next>audio.currentTime?next:audio.currentTime+.14;if(at-audio.currentTime>4){fail('De audioverbinding is te traag.');return;}
  const s=audio.createBufferSource();s.buffer=b;s.connect(speakerGain);sources.add(s);
  s.onended=()=>{sources.delete(s);s.disconnect();if(!sources.size&&!closed){confirmResearchPlayback();if(!ended)onFase(nextPhase);}};
  s.start(at);heardAudio=true;next=at+b.duration;onFase('speaking');
 };
 const finish=(message?:string)=>{
  if(closed||ended)return;ended=true;stopMic();
  const delay=Math.max(0,Math.min(4500,(next-audio.currentTime)*1000+60));
  clearTimeout(connectTimer);finishTimer=window.setTimeout(()=>{if(!closed){if(message)fail(message);else{stop();onFase('ended');}}},delay);
 };
 const onPacket=(packet:PhonicLivePacket)=>{
  if(closed||ended)return;
  if(packet.type===1){if(!authorized||!started){fail('Ongeldig antwoord van Sam.');return;}play(packet.audio);return;}
  const v=packet.control;
  if(!authorized){
   if(v.type!=='ready'||Object.keys(v).length!==1){fail('De beveiligde verbinding is geweigerd.');return;}
   authorized=true;started=true;enqueue({type:2,control:{type:'start'}});return;
  }
  if(v.type==='error'){fail(phonicLiveErrorMessage(v.cause));return;}
  if(v.type==='research_feedback'){if(typeof v.token==='string'&&/^[a-f0-9]{32}$/.test(v.token)){researchReceipt=v.token;confirmResearchPlayback();}return;}
  if(v.type==='remote_interrupt'){nextPhase='listening';clearPlayback();onFase('listening');return;}
  if(v.type==='ended'){finish();return;}
  if(v.type==='state'){
   if(v.active===false){finish(v.state==='error'?'De verbinding met Sam is onderbroken.':undefined);return;}
   if(v.active===true&&(v.state==='listening'||v.state==='thinking'||v.state==='speaking')){
    if(!ready){ready=true;clearTimeout(connectTimer);worklet?.port.postMessage({type:'active',value:true});}
    nextPhase=v.state;onFase(sources.size&&v.state==='listening'?'speaking':v.state);
   }else if(v.active===true&&v.state==='connecting')onFase('connecting');
  }
 };
 const openTransport=async()=>{
  // The ticket is issued only after mic permission and worklet are ready.
  const r=await fetch('/api/work-bridge/phonic-ticket',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.any([c.signal,AbortSignal.timeout(10000)])});
  if(!r.ok)throw Error(r.status===401||r.status===403?'auth':'offline');
  const ticket=leesPhonicLiveTicket(await r.json());if(!ticket)throw Error('offline');
  const key=await phonicLiveKey(ticket.key);ticket.key="";if(closed)return;
  cipher=phonicLiveCipher(key,ticket.sessie);
  const ws=new WebSocket(ticket.url);socket=ws;ws.binaryType='arraybuffer';
  ws.onopen=()=>{if(closed||Date.now()>=ticket.expires){closeSocket();if(!closed)fail('De verbinding is verlopen. Probeer opnieuw.');return;}ws.send(JSON.stringify({type:'auth',sessie:ticket.sessie,ticket:ticket.ticket}));ticket.ticket="";};
  ws.onerror=()=>{if(!closed&&!ended)fail('Sam op je Mac is niet bereikbaar.');};
  ws.onclose=()=>{if(!closed&&!ended)fail('Verbinding met Sam verbroken.');};
  ws.onmessage=e=>{
   if(closed||ended)return;
   if(!(e.data instanceof ArrayBuffer)||receivePending>=100){fail('Ongeldig antwoord van de beveiligde verbinding.');return;}
   const data=e.data;receivePending++;
   receiveChain=receiveChain.then(async()=>{if(!closed&&cipher)onPacket(await cipher.open(data));}).catch(()=>fail('De beveiligde verbinding is ongeldig.')).finally(()=>{receivePending--;});
  };
 };
 if(!audio.audioWorklet){void resume.catch(()=>{});fail('AudioWorklet is niet beschikbaar in deze browser.');return NOOP;}
 void Promise.all([resume,navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false}).then(s=>{
  if(closed){s.getTracks().forEach(t=>t.stop());throw Error('cancelled');}stream=s;return s;
 }),audio.audioWorklet.addModule('/phonic-mobile-pcm.js')]).then(()=>{
  if(closed||!stream)return;
  const source=audio.createMediaStreamSource(stream);worklet=new AudioWorkletNode(audio,'focus-sam-pcm',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
  const silence=audio.createGain();silence.gain.value=0;source.connect(worklet);worklet.connect(silence);silence.connect(audio.destination);
  worklet.port.onmessage=e=>{if(!closed&&ready&&!muted&&e.data instanceof ArrayBuffer&&e.data.byteLength===640)enqueue({type:1,audio:e.data});};
  return openTransport();
 }).catch(e=>{if(!closed)fail(e?.name==='NotAllowedError'?'Geef Focus microfoontoegang om te bellen.':e?.message==='auth'?'Meld je opnieuw aan bij Focus.':'Sam op je Mac is niet bereikbaar of audio kon niet starten.');});
 return {stop,speaker(next){return !closed&&!next&&!!applied;},mute(value){
  if(closed||muted===value)return;muted=value;
  stream?.getAudioTracks().forEach(t=>{t.enabled=!value;});worklet?.port.postMessage({type:'mute',value});
 }};
}
