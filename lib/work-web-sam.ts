import type {SamAudioMeter} from './sam-stem';
export const STILLE_METER:SamAudioMeter={gemiddeld:-160,piek:-160};
export type SamWebAudio={mime:'audio/wav';base64:string};
export type SamWebBeurt={vraag:string;antwoord:string};
// Only a bounded audio payload from the authenticated bridge, never an URL
// or external media provider. An invalid reply is not played.
export function leesSamWebAudio(v:unknown):ArrayBuffer|null{
 if(!v||typeof v!=='object')return null;
 const a=v as Partial<SamWebAudio>;
 if(a.mime!=='audio/wav'||typeof a.base64!=='string'||a.base64.length<60||a.base64.length>8_000_000||a.base64.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(a.base64))return null;
 try{
  const raw=atob(a.base64),bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
  if(raw.slice(0,4)!=='RIFF'||raw.slice(8,12)!=='WAVE'||bytes.length<44||new DataView(bytes.buffer).getUint32(4,true)!==bytes.length-8)return null;
  return bytes.buffer;
 }catch{return null;}
}
export function leesSamWebAntwoord(v:unknown):{antwoord:string;audio:SamWebAudio|null;vraag?:string}|null{
 if(!v||typeof v!=='object')return null;
 const r=v as {antwoord?:unknown;audio?:unknown;vraag?:unknown};
 if(typeof r.antwoord!=='string'||!r.antwoord.trim()||r.antwoord.length>4000)return null;
 return {antwoord:r.antwoord.trim(),audio:leesSamWebAudio(r.audio)?r.audio as SamWebAudio:null,...(typeof r.vraag==='string'&&r.vraag.trim()&&r.vraag.length<=2400?{vraag:r.vraag.trim()}:{})};
}
export function korteSamWebContext(beurten:SamWebBeurt[]):SamWebBeurt[]{
 const clean=(v:string,n:number)=>v.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'').trim().slice(0,n).trim();
 return beurten.slice(-3).map(b=>({vraag:clean(b.vraag,350),antwoord:clean(b.antwoord,650)})).filter(b=>b.vraag&&b.antwoord);
}
/** An explicitly unlocked, short-lived playback engine. Output gain is local;
 * no browser text-to-speech or microphone service and no persisted audio. */
export function openSamWebAudio(){
 const C=window.AudioContext;if(!C)return null;
 let audio:AudioContext;try{audio=new C();}catch{return null;}
 const analyser=audio.createAnalyser(),gain=audio.createGain();analyser.fftSize=256;
 analyser.connect(gain);gain.connect(audio.destination);
 // Start within the gesture, not after the remote request succeeds.
 const ready=Promise.race([audio.resume().then(()=>true).catch(()=>false),new Promise<boolean>(resolve=>setTimeout(()=>resolve(false),2500))]);
 const samples=new Float32Array(analyser.fftSize);let source:AudioBufferSourceNode|null=null,disposed=false;
 const stop=()=>{disposed=true;if(source){try{source.stop();}catch{}source.disconnect();source=null;}void audio.close().catch(()=>{});};
 return {
  mute(value:boolean){if(!disposed)gain.gain.value=value?0:1;},
  meter():SamAudioMeter{if(!source||disposed||gain.gain.value===0)return STILLE_METER;analyser.getFloatTimeDomainData(samples);let sum=0,piek=0;for(const x of samples){sum+=x*x;piek=Math.max(piek,Math.abs(x));}return {gemiddeld:20*Math.log10(Math.max(1e-8,Math.sqrt(sum/samples.length))),piek:20*Math.log10(Math.max(1e-8,piek))};},
  stop,
  async play(v:unknown,signal:AbortSignal){
   const bytes=leesSamWebAudio(v);if(!bytes||disposed||signal.aborted||!await ready)return false;
   try{
    const buffer=await audio.decodeAudioData(bytes);if(disposed||signal.aborted||buffer.duration<=0||buffer.duration>180)return false;
    return await new Promise<boolean>(resolve=>{
     const s=audio.createBufferSource();source=s;s.buffer=buffer;s.connect(analyser);let done=false;
     let timer:ReturnType<typeof setTimeout>;
     const finish=(ok:boolean)=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',cancel);s.onended=null;s.disconnect();if(source===s)source=null;resolve(ok);};
     const cancel=()=>{try{s.stop();}catch{}finish(false);};
     timer=setTimeout(cancel,(buffer.duration+3)*1000);
     s.onended=()=>finish(!disposed&&!signal.aborted);signal.addEventListener('abort',cancel,{once:true});
     if(signal.aborted){cancel();return;}s.start();
    });
   }catch{return false;}
  },
 };
}

/** Canonical 16 kHz, mono signed PCM16 WAV. One bounded, explicit recording;
 * no browser recognizer and no upload until the owner presses send. */
export function maakSamVraagWav(frames:Uint8Array[]):SamWebAudio|null{
 const n=frames.reduce((sum,f)=>sum+f.length,0);if(n<640||n>480000||n%2||frames.some(f=>f.length!==640))return null;
 const bytes=new Uint8Array(44+n),v=new DataView(bytes.buffer);
 const id=(offset:number,s:string)=>{for(let i=0;i<s.length;i++)bytes[offset+i]=s.charCodeAt(i);};
 id(0,'RIFF');v.setUint32(4,36+n,true);id(8,'WAVE');id(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,16000,true);v.setUint32(28,32000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);id(36,'data');v.setUint32(40,n,true);
 let offset=44;for(const f of frames){bytes.set(f,offset);offset+=f.length;}
 let raw='';for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return {mime:'audio/wav',base64:btoa(raw)};
}
export function openSamWebMic(signal:AbortSignal,onReady:(recording:boolean)=>void,onMax:(audio:SamWebAudio|null)=>void,onError:()=>void){
 let stream:MediaStream|null=null,context:AudioContext|null=null,worklet:AudioWorkletNode|null=null,frames:Uint8Array[]=[],closed=false,timer:ReturnType<typeof setTimeout>|undefined;
 const cleanup=()=>{closed=true;clearTimeout(timer);signal.removeEventListener('abort',cancel);stream?.getTracks().forEach(t=>t.stop());stream=null;worklet?.disconnect();worklet=null;void context?.close().catch(()=>{});context=null;};
 const cancel=()=>{cleanup();frames=[];};
 const finish=()=>{if(closed)return null;const audio=maakSamVraagWav(frames);cancel();return audio;};
 signal.addEventListener('abort',cancel,{once:true});
 try{
  if(signal.aborted||!navigator.mediaDevices?.getUserMedia||!window.AudioContext)throw Error('Microfoon niet beschikbaar');
  context=new AudioContext();const c=context;
  if(!c.audioWorklet)throw Error('AudioWorklet niet beschikbaar');
  onReady(false);const resume=c.resume();
  void Promise.all([resume,navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false}).then(s=>{if(closed){s.getTracks().forEach(t=>t.stop());throw Error('Geannuleerd');}stream=s;return s;}),c.audioWorklet.addModule('/phonic-mobile-pcm.js')]).then(()=>{
   if(closed||!stream)return;
   const source=c.createMediaStreamSource(stream),w=new AudioWorkletNode(c,'focus-sam-pcm',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]}),silence=c.createGain();worklet=w;silence.gain.value=0;source.connect(w);w.connect(silence);silence.connect(c.destination);
   w.port.onmessage=e=>{if(closed||!(e.data instanceof ArrayBuffer)||e.data.byteLength!==640)return;frames.push(new Uint8Array(e.data));if(frames.length===750)onMax(finish());};
   w.port.postMessage({type:'active',value:true});onReady(true);timer=setTimeout(()=>{if(!closed)onMax(finish());},15000);
  }).catch(()=>{if(!closed){cancel();onError();}});
 }catch{cancel();onError();}
 return {finish,cancel};
}
