import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {VoiceRelay,voiceAuthorized,voiceFrame,voiceOffer,VOICE_PCM_CLIENT,VOICE_MAX} from './voice-relay.mjs';
import {startVoicePipe,LOCAL_VOICE_URL} from './connector.mjs';
const env={WORK_BRIDGE_RELAY_TOKEN:'a'.repeat(43),WORK_BRIDGE_MAC_TOKEN:'b'.repeat(43),VOICE_WEB_ORIGIN:'https://fixture.example.invalid'};
const sessie='0123456789abcdef0123456789abcdef',ticket='c'.repeat(43),sealed={v:1,iv:'a'.repeat(16),ct:'b'.repeat(40)};
const ticketHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(ticket))),x=>x.toString(16).padStart(2,'0')).join('');
const register=(over={})=>new Request('https://worker.example.invalid/voice/register',{method:'POST',headers:{Authorization:'Bearer '+env.WORK_BRIDGE_RELAY_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({sessie,ticketHash,expires:Date.now()+25_000,envelope:sealed,...over})});
const web=(origin=env.VOICE_WEB_ORIGIN)=>new Request('https://worker.example.invalid/voice/web',{headers:{Origin:origin,Upgrade:'websocket'}});
const mac=(id=sessie)=>new Request('https://worker.example.invalid/voice/mac',{headers:{Authorization:'Bearer '+env.WORK_BRIDGE_MAC_TOKEN,Upgrade:'websocket','X-Focus-Voice-Session':id}});
class Socket extends EventEmitter{constructor(url,opts){super();this.url=url;this.opts=opts;this.readyState=1;this.bufferedAmount=0;this.sent=[];this.closed=false;}send(v){assert(!this.closed);this.sent.push(v);}close(){this.closed=true;this.readyState=3;}terminate(){this.close();}}
const frame=(dir,seq,t=1,len=dir==='client'?VOICE_PCM_CLIENT:665)=>{const a=new Uint8Array(len);a[0]=t;new DataView(a.buffer).setBigUint64(1,BigInt(seq));a.fill(97,9);return a;};
test('owner-only relay registration, strict browser origin, one-shot proof, opaque frames, rate/backpressure/close',async()=>{
 const tags=new Map(),dataMac=new Socket(),upgrades=[];const ctx={getWebSockets:t=>tags.get(t)||[],acceptWebSocket:(s,ts)=>{for(const t of ts)tags.set(t,[...(tags.get(t)||[]),s]);}};
 const voice=new VoiceRelay(ctx,env,{mac:()=>dataMac,makePair:()=>{const c=new Socket(),s=new Socket();upgrades.push(s);return [c,s];},makeUpgrade:()=>new Response(null,{status:200})});
 assert.equal((await voiceAuthorized(web('https://evil.invalid'),env)).status,403);assert.equal((await voiceAuthorized(new Request('https://worker.example.invalid/voice/mac',{headers:{Upgrade:'websocket',Authorization:'Bearer '+env.WORK_BRIDGE_RELAY_TOKEN,'X-Focus-Voice-Session':sessie}}),env)).status,401);
 assert.equal((await voice.fetch(web())).status,409);assert.equal((await voice.fetch(register({expires:Date.now()+60_000}))).status,400);assert.equal((await voice.fetch(register())).status,200);assert.equal((await voice.fetch(register())).status,429);
 assert.equal((await voice.fetch(web())).status,200);const wrong=upgrades.at(-1);await voice.message(wrong,JSON.stringify({type:'auth',sessie,ticket:'d'.repeat(43)}));assert(wrong.closed);assert.equal(dataMac.sent.length,0);
 assert.equal((await voice.fetch(web())).status,200);const browser=upgrades.at(-1);await voice.message(browser,JSON.stringify({type:'auth',sessie,ticket}));assert.deepEqual(voiceOffer(dataMac.sent[0]),{type:'voice_offer',sessie,envelope:sealed});assert.equal((await voice.fetch(web())).status,409);assert.equal((await voice.fetch(mac('f'.repeat(32)))).status,409);assert.equal((await voice.fetch(mac())).status,200);const native=upgrades.at(-1);
 const start=frame('client',0,2,64),ack=frame('server',0,2,64);await voice.message(native,ack);assert.deepEqual(browser.sent[0],ack);await voice.message(browser,start);assert.deepEqual(native.sent[0],start);await voice.message(browser,frame('client',1));assert.equal(native.sent[1].length,VOICE_PCM_CLIENT);
 assert.equal(voiceFrame(frame('client',2,1,666),'client',2n),null);assert.equal(voiceFrame(frame('server',1,1,VOICE_MAX+1),'server',1n),null);
 native.bufferedAmount=2_000_001;await voice.message(browser,frame('client',2));assert(browser.closed&&native.closed);assert.equal((await voice.fetch(web())).status,409);
});
test('connector uses fixed local loopback and authorized separate lane only; bidirectional close',()=>{
 const sockets=[];class WS extends Socket{constructor(u,o){super(u,o);sockets.push(this);}}
 let ended=false;const stop=startVoicePipe({url:'wss://worker.example.invalid/connect',token:env.WORK_BRIDGE_MAC_TOKEN,WebSocket:WS,offer:{type:'voice_offer',sessie,envelope:sealed},onEnd:()=>ended=true});
 const edge=sockets[0];assert.equal(edge.url,'wss://worker.example.invalid/voice/mac');assert.equal(edge.opts.headers.Authorization,'Bearer '+env.WORK_BRIDGE_MAC_TOKEN);assert.equal(edge.opts.headers['X-Focus-Voice-Session'],sessie);edge.emit('open');const local=sockets[1];assert.equal(local.url,LOCAL_VOICE_URL);assert(!local.opts.headers);local.emit('open');assert.deepEqual(JSON.parse(local.sent[0]),{type:'auth',envelope:sealed});local.emit('message',frame('server',0,2,64),true);assert.equal(edge.sent.length,1);edge.emit('message',frame('client',0,2,64),true);assert.equal(local.sent.length,2);edge.emit('close');assert(ended&&edge.closed&&local.closed);stop();
});
