import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {webcrypto,createDecipheriv} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const root=new URL('../',import.meta.url).href;
registerHooks({resolve(s,c,next){if((c.parentURL??'').startsWith(root)&&!(c.parentURL??'').includes('/node_modules/')&&(s.startsWith('./')||s.startsWith('../'))&&!['.ts','.js','.mjs'].some(ext=>s.endsWith(ext)))return next(s+'.ts',c);return next(s,c);}});
Object.defineProperty(globalThis,'crypto',{configurable:true,value:webcrypto});
const {phonicLiveCipher,phonicLiveKey,leesPhonicLiveTicket}=await import('../lib/work-web-phonic-crypto.ts');
const {startSamWebGesprek,phonicLiveErrorMessage}=await import('../lib/work-web-sam-session.ts');
assert.match(phonicLiveErrorMessage('provider_rejected'),/geweigerd/);
assert.match(phonicLiveErrorMessage('budget_limit'),/maandlimiet/);
assert.match(phonicLiveErrorMessage('local_busy'),/al in gesprek/);
assert.equal(phonicLiveErrorMessage('untrusted provider text'),phonicLiveErrorMessage(undefined));
const keyBytes=Buffer.alloc(32,7),session='ab'.repeat(16),ticket='a'.repeat(43),key=keyBytes.toString('base64url');
const url='wss://fixture.workers.dev/voice/web';
const fresh=()=>({sessie:session,key,ticket,expires:Date.now()+30000,url});
assert(leesPhonicLiveTicket(fresh()));assert.equal(leesPhonicLiveTicket({...fresh(),url:url+'?ticket=secret'}),null);
assert.equal(leesPhonicLiveTicket({...fresh(),expires:Date.now()-1}),null);
let frames=[],Processor;
class Base{constructor(){this.port={postMessage:b=>frames.push(b.slice(0)),onmessage:null};}}
const sandbox=vm.createContext({sampleRate:48000,AudioWorkletProcessor:Base,registerProcessor:(_n,p)=>Processor=p,Int16Array,Math});
vm.runInContext(readFileSync(new URL('../public/phonic-mobile-pcm.js',import.meta.url),'utf8'),sandbox);
const processor=new Processor();
const synth=()=>processor.process([[new Float32Array(960).fill(.25)]],[[new Float32Array(960)]]);
synth();assert.equal(frames.length,0);
processor.port.onmessage({data:{type:'active',value:true}});synth();assert.equal(frames.length,1);assert.equal(frames[0].byteLength,640);
const example=frames[0].slice(0);
processor.port.onmessage({data:{type:'mute',value:true}});synth();assert(new Int16Array(frames.at(-1)).every(x=>x===0));
let resolveMic,ws,work,authRequests=0,stopped=false,played=[],phases=[],sent=[],audioSources=[];
const track={enabled:true,stop(){stopped=true}};
const mic=new Promise(r=>resolveMic=r);
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{getUserMedia:()=>mic}}});
const win=new EventTarget(),doc=new EventTarget();globalThis.window=Object.assign(win,{setTimeout,AudioContext:null});globalThis.document=Object.assign(doc,{visibilityState:'visible'});
class Node{connect(x){return x}disconnect(){}}
class Work extends Node{constructor(){super();work=this;this.port={onmessage:null,postMessage(){}}}}
class Context{
 currentTime=0;state="running";destination={};audioWorklet={addModule:async path=>assert.equal(path,'/phonic-mobile-pcm.js')};
 createGain(){return Object.assign(new Node(),{gain:{value:1}})}
 createAnalyser(){return Object.assign(new Node(),{fftSize:256,getFloatTimeDomainData(){}})}
 createMediaStreamSource(){return new Node()}
 createBuffer(ch,len,rate){assert.equal(ch,1);assert.equal(rate,24000);return {duration:len/rate,getChannelData:()=>new Float32Array(len)}}
 createBufferSource(){const n=Object.assign(new Node(),{start(){played.push('start')},stop(){played.push('stop')}});audioSources.push(n);return n}
 resume(){return Promise.resolve()}close(){return Promise.resolve()}
}
class Socket{static OPEN=1;readyState=0;bufferedAmount=0;constructor(value){assert.equal(value,url);ws=this}send(s){sent.push(s)}close(){this.readyState=3}}
window.AudioContext=Context;globalThis.AudioContext=Context;globalThis.AudioWorkletNode=Work;globalThis.WebSocket=Socket;globalThis.requestAnimationFrame=()=>1;globalThis.cancelAnimationFrame=()=>{};
globalThis.fetch=async(path,o)=>{assert.equal(path,'/api/work-bridge/phonic-ticket');assert.equal(o.body,'{}');assert.equal(o.credentials,'same-origin');authRequests++;return Response.json(fresh())};
const tick=async()=>{await new Promise(r=>setTimeout(r,20));};
const ctl=new AbortController(),call=startSamWebGesprek('fixture@example.invalid',ctl.signal,p=>phases.push(p),()=>{});
assert.equal(authRequests,0);assert.equal(ws,undefined);
resolveMic({getTracks:()=>[track],getAudioTracks:()=>[track]});await tick();assert.equal(authRequests,1);
ws.readyState=Socket.OPEN;ws.onopen();assert.deepEqual(JSON.parse(sent[0]),{type:'auth',sessie:session,ticket});
assert.equal(sent.length,1,'no paid start before authenticated ACK');
const server=phonicLiveCipher(await phonicLiveKey(key),session,'server');
const receive=async control=>{ws.onmessage({data:await server.seal({type:2,control})});await tick()};
await receive({type:'ready'});assert.equal(sent.length,2);
assert.deepEqual((await server.open(sent[1])).control,{type:'start'});
// Independently verify nonce and AAD bytes for the actual client seq0 frame.
const raw=Buffer.from(sent[1]),iv=Buffer.concat([Buffer.from('CLNT'),Buffer.alloc(8)]);
const decipher=createDecipheriv('aes-256-gcm',keyBytes,iv);decipher.setAAD(Buffer.concat([Buffer.from('focus-phonic-live-v1:'+session+':client'),raw.subarray(0,9)]));decipher.setAuthTag(raw.subarray(-16));
assert.deepEqual(JSON.parse(Buffer.concat([decipher.update(raw.subarray(9,-16)),decipher.final()]).toString()),{type:'start'});
work.port.onmessage({data:example});await tick();assert.equal(sent.length,2,'no mic frames before Phonic ready');
await receive({type:'state',state:'listening',active:true});assert.equal(phases.at(-1),'listening');
work.port.onmessage({data:example});await tick();assert.equal(sent.length,3);assert.deepEqual(Buffer.from((await server.open(sent[2])).audio),Buffer.from(example));
ws.onmessage({data:await server.seal({type:1,audio:new Int16Array(480).buffer})});await tick();assert.equal(phases.at(-1),'speaking');assert.deepEqual(played,['start']);
call.mute(true);assert.equal(track.enabled,false);work.port.onmessage({data:example});await tick();assert.equal(sent.length,3,'no live mic PCM while muted');
call.mute(false);assert.equal(track.enabled,true);work.port.onmessage({data:example});await tick();assert.equal(sent.length,4);await server.open(sent[3]);
const receipt='a'.repeat(32);
await receive({type:'research_feedback',token:receipt});assert.equal(sent.length,4,'no feedback before actual audio drains');
audioSources.at(-1).onended();await tick();assert.equal(sent.length,5);assert.deepEqual((await server.open(sent[4])).control,{type:'feedback',token:receipt});
ws.onmessage({data:await server.seal({type:1,audio:new Int16Array(480).buffer})});await tick();
await receive({type:'research_feedback',token:'b'.repeat(32)});assert.equal(sent.length,5);
await receive({type:'remote_interrupt'});audioSources.at(-1).onended();await tick();assert.equal(sent.length,5,'interrupted response is never acknowledged');
ws.onmessage({data:await server.seal({type:1,audio:new Int16Array(480).buffer})});await tick();
call.stop();assert(stopped);assert(played.includes('stop'));work.port.onmessage({data:example});await tick();
assert.equal(ws.readyState,3);assert.deepEqual((await server.open(sent[5])).control,{type:'stop'});assert.equal(sent.length,6,'one explicit start; one verified playback receipt; one stop; no hidden retry');
await assert.rejects(server.open(sent[3]),'replayed client PCM rejected');
const clientSrc=readFileSync(new URL('../components/WebSamLijnen.tsx',import.meta.url),'utf8');
assert(!clientSrc.includes('hermes-audio')&&!clientSrc.includes('openSamWebMic')&&!clientSrc.includes('workBridgeRequest'));
assert(clientSrc.includes('if(next){stop();')&&clientSrc.includes('Unmuting via the header NEVER starts'));
const optIn=readFileSync(new URL('../components/PhonicInstellingen.tsx',import.meta.url),'utf8').split('function PhonicLiveGrant(')[1].split('function useConfig(')[0];
assert(optIn.includes('live-grant-status')&&optIn.includes('live-grant'));
assert(optIn.includes('next===undefined?{}:{enabled:next}')&&optIn.includes('void vraag();'));
assert(optIn.includes('onChange={()=>void vraag(!enabled)}')&&!optIn.includes('localStorage')&&!optIn.includes('vraag(true)'));
assert(optIn.includes('(!enabled&&(!phonicAan||!configured||actief))'),'revoke remains possible during a live session');

const modal=readFileSync(new URL('../components/MobieleSam.tsx',import.meta.url),'utf8'),css=readFileSync(new URL('../app/globals.css',import.meta.url),'utf8');
assert(modal.includes('d.showModal();titel.current?.focus({preventScroll:true})')&&modal.includes('tabIndex={-1}'));
assert(modal.includes('onClick={bedienGesprek}')&&modal.includes('active?<PhoneOff size={29}')&&modal.includes(':<Phone size={29}'));
assert(modal.includes('faseRef.current="ended";setFase("ended")')&&modal.includes('onClick={dismiss}><ChevronDown'));
assert(modal.includes('<span className="sr-only" role="status">{speakerHint}</span>')&&!modal.includes('Opnieuw verbinden'));
assert(/mobiele-sam-bellen[^\n]*#47ce76/.test(css)&&css.includes('.mobiele-sam-terug:focus-visible {outline:2px solid currentColor'));
console.log('Realtime web/PWA: explicit mic+ticket, exact AEAD wire and sequence, unpaid ACK then one start, 20ms input/24k playback, mute/hangup + no hidden retry: OK');
