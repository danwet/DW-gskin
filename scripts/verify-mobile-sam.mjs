import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {valideerSamKoppeling,startMobieleSam,testSamPriveverbinding} from "../lib/mobiele-sam.ts";
const code="a".repeat(43),k=valideerSamKoppeling("https://mac.fixture.ts.net",code);
assert.equal(k.adres,"https://mac.fixture.ts.net");
for(const invalid of ["http://mac.fixture.ts.net","https://mac.fixture.ts.net.evil.example","https://mac.fixture.ts.net:33","https://someone@mac.fixture.ts.net","https://mac.fixture.ts.net/sam","https://mac.fixture.ts.net/?secret=1"])assert.equal(valideerSamKoppeling(invalid,code),null);
assert.equal(valideerSamKoppeling("https://mac.fixture.ts.net","short"),null);
// Real worklet code, isolated VM with synthetic sine input. Assert exactly
// 20ms frames and correct rate at 48 and 44.1kHz; no saved audio.
for(const rate of [48000,44100]){
 const frames=[];let Processor;
 class Base{constructor(){this.port={postMessage:b=>frames.push(new Int16Array(b.slice(0))),onmessage:null}}}
 const context=vm.createContext({sampleRate:rate,AudioWorkletProcessor:Base,registerProcessor:(_n,p)=>Processor=p,Int16Array,Math});
 vm.runInContext(fs.readFileSync(new URL("../public/phonic-mobile-pcm.js",import.meta.url),"utf8"),context);
 const p=new Processor();p.port.onmessage({data:{type:"active",value:true}});
 for(let i=0;i<rate;i+=128){let a=Float32Array.from({length:Math.min(128,rate-i)},(_,n)=>Math.sin((i+n)*.08)*.2);p.process([[a]],[[new Float32Array(a.length)]]);}
 assert.equal(frames.length,50);assert(frames.every(f=>f.length===320));assert(frames.some(f=>f.some(x=>x!==0)));
 frames.length=0;p.port.onmessage({data:{type:"mute",value:true}});
 for(let i=0;i<rate;i+=128)p.process([[new Float32Array(Math.min(128,rate-i)).fill(.8)]],[[new Float32Array(Math.min(128,rate-i))]]);
 assert(frames.slice(1).every(f=>f.every(x=>x===0)));
}
const phases=[],sent=[];let ws,micResolved;
const mic=new Promise(resolve=>micResolved=resolve);
Object.defineProperty(globalThis,"navigator",{configurable:true,value:{mediaDevices:{getUserMedia:()=>mic}}});
class Node{connect(x){return x}disconnect(){}}
class Work extends Node{port={postMessage(){},onmessage:null};}
class Context{currentTime=0;destination={};audioWorklet={addModule:async()=>{}};
 createGain(){return Object.assign(new Node(),{gain:{value:1}})}
 createAnalyser(){return Object.assign(new Node(),{fftSize:256,getFloatTimeDomainData(){}})}
 createMediaStreamSource(){return new Node()}resume(){return Promise.resolve()}close(){return Promise.resolve()}
}
class Socket{static OPEN=1;readyState=0;bufferedAmount=0;constructor(url){assert.equal(url,"wss://mac.fixture.ts.net/sam/ws");ws=this}send(s){sent.push(s)}close(){this.readyState=3}}
globalThis.window={AudioContext:Context,setTimeout};globalThis.AudioContext=Context;globalThis.AudioWorkletNode=Work;globalThis.WebSocket=Socket;globalThis.requestAnimationFrame=()=>1;globalThis.cancelAnimationFrame=()=>{};
const ctl=new AbortController();let trackStopped=false;
const call=startMobieleSam(k,ctl.signal,(p)=>phases.push(p),()=>{});
assert.equal(phases[0],"connecting");assert(ws);ws.readyState=Socket.OPEN;ws.onopen();assert.equal(sent.length,0);
micResolved({getTracks:()=>[{stop(){trackStopped=true}}]});await new Promise(r=>setTimeout(r,0));
assert.equal(JSON.parse(sent[0]).type,"auth");assert.equal(JSON.parse(sent[0]).token,code);
ws.onmessage({data:JSON.stringify({type:"state",state:"listening",active:true})});assert.equal(phases.at(-1),"listening");
call.stop();assert(trackStopped);assert.equal(JSON.parse(sent.at(-1)).type,"stop");assert.equal(ws.readyState,3);
console.log("Mobile Sam: veilige .ts.net-adressen, 16kHz 20ms PCM, direct verbinden, authenticatie pas met microfoon, ophangen/cleanup: OK");

// The separate private-route probe neither starts the mic nor sends auth/stop.
const before=sent.length;
globalThis.fetch=async (url,options)=>{assert.equal(url,"https://mac.fixture.ts.net/sam/health");assert.equal(options.credentials,"omit");return new Response(null,{status:403})};
const previousSocket=ws;const probe=testSamPriveverbinding("mac.fixture.ts.net");assert.equal(ws,previousSocket);await new Promise(r=>setTimeout(r,0));assert.notEqual(ws,previousSocket);ws.readyState=Socket.OPEN;ws.onopen();
const probeResult=await probe;assert(probeResult.includes("HTTP 403"));assert(probeResult.includes("101"));assert.equal(sent.length,before);assert.equal(ws.readyState,3);
console.log("Separate mobile probe: reachable refusal distinguished from transport failure, no authentication or audio transmitted.");

// The private dashboard uses an HttpOnly gateway session, never a JS pairing token.
globalThis.location={origin:"https://mac.fixture.ts.net"};
const beforePrivate=sent.length;const privateCall=startMobieleSam({adres:location.origin,code:""},new AbortController().signal,()=>{},()=>{},true);ws.readyState=Socket.OPEN;ws.onopen();await new Promise(r=>setTimeout(r,0));assert.deepEqual(JSON.parse(sent[beforePrivate]),{type:"auth_private"});privateCall.stop();
console.log("Private dashboard uses same-origin authenticated session, no JS pairing token.");

// Public standby must request browser-supported LNA on the existing user-click
// route, and must not open a socket or send auth before the HTTPS response.
globalThis.location={origin:"https://public.fixture.invalid"};
const NativeRequest=globalThis.Request;globalThis.Request=class extends NativeRequest{constructor(url,init){super(url,init);this.targetAddressSpace=init.targetAddressSpace;}};
navigator.permissions={query:async()=>({state:"granted"})};
let resolveHealth;globalThis.fetch=(url,options)=>{assert.equal(url,"https://mac.fixture.ts.net/sam/health");assert.equal(options.targetAddressSpace,"local");assert.equal(options.credentials,"omit");return new Promise(r=>resolveHealth=r)};
const beforeLnaSocket=ws,beforeLna=sent.length;const lna=startMobieleSam(k,new AbortController().signal,()=>{},()=>{});assert.equal(ws,beforeLnaSocket);assert.equal(sent.length,beforeLna);resolveHealth(new Response(null,{status:200}));await new Promise(r=>setTimeout(r,0));assert.notEqual(ws,beforeLnaSocket);ws.readyState=Socket.OPEN;ws.onopen();await new Promise(r=>setTimeout(r,0));assert.equal(JSON.parse(sent[beforeLna]).token,code);lna.stop();
navigator.permissions={query:async()=>({state:"denied"})};globalThis.fetch=async()=>{throw Error("Denied")};const deniedSocket=ws,deniedSent=sent.length,deniedPhases=[];startMobieleSam(k,new AbortController().signal,(p)=>deniedPhases.push(p),()=>{});await new Promise(r=>setTimeout(r,0));assert.equal(ws,deniedSocket);assert.equal(sent.length,deniedSent);assert.equal(deniedPhases.at(-1),"error");globalThis.Request=NativeRequest;
console.log("Public PWA: supported explicit local-network probe before websocket; denied permission fails closed.");
