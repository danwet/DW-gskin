import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {RelayCore,routeAuthorized} from './relay-core.mjs';
import {MAX_BODY,MAX_FRAME,POST_PATH,MAC_PATH,BROKER_URL,envelope,parseEnvelope,responseFrame,boundedText} from './protocol.mjs';
import {SocketSession,forwardPacket,configFromEnv,startConnector} from './connector.mjs';
const env={WORK_BRIDGE_RELAY_TOKEN:'relay_'+ 'a'.repeat(48),WORK_BRIDGE_MAC_TOKEN:'mac_'+'b'.repeat(48)};
const packet={v:1,iv:'a'.repeat(16),ct:'b'.repeat(32)};
const other={v:1,iv:'z'.repeat(16),ct:'c'.repeat(48)};
const url='https://example.invalid';
const bearer=t=>'Bearer '+t;
const post=(body=packet,token=env.WORK_BRIDGE_RELAY_TOKEN,path=POST_PATH,headers={})=>new Request(url+path,{method:'POST',headers:{authorization:bearer(token),'content-type':'application/json',...headers},body:typeof body==='string'?body:JSON.stringify(body)});
const mac=(token=env.WORK_BRIDGE_MAC_TOKEN,path=MAC_PATH)=>new Request(url+path,{headers:{authorization:bearer(token),upgrade:'websocket'}});
class FakeSocket extends EventEmitter{
  constructor(){super();this.readyState=1;this.sent=[];}
  send(text){if(this.readyState!==1)throw Error('closed');this.sent.push(text);}
  close(){this.readyState=3;this.emit('close');}
  terminate(){this.close();}
}
function fixture(timeout=200){
  const sockets=[];
  const ctx={getWebSockets:()=>sockets.filter(s=>s.readyState===1),acceptWebSocket(s){sockets.push(s);}};
  const core=new RelayCore(ctx,env,{makePair:()=>[{},new FakeSocket()],makeUpgrade:()=>new Response(null,{status:200}),timeout,enableHeartbeat:false});
  return {core,sockets,async connect(){assert.equal((await core.fetch(mac())).status,200);return sockets.at(-1);}};
}
async function until(pred,ms=3000){
  const end=Date.now()+ms;while(!pred()){if(Date.now()>end)throw new Error('fixture timeout');await new Promise(r=>setTimeout(r,1));}
}
const decode=socket=>JSON.parse(socket.sent.at(-1));
const json=(p,status=200)=>new Response(JSON.stringify(p),{status,headers:{'content-type':'application/json'}});
test('auth, distinct endpoints, strict method, path, headers and configuration',async()=>{
  for(const [req,status] of [[post(packet,env.WORK_BRIDGE_MAC_TOKEN),401],[mac(env.WORK_BRIDGE_RELAY_TOKEN),401],[post(packet,env.WORK_BRIDGE_RELAY_TOKEN,POST_PATH+'?x=1'),404],[post(packet,env.WORK_BRIDGE_RELAY_TOKEN,'/unknown'),404],[new Request(url+POST_PATH),405],[post(packet,env.WORK_BRIDGE_RELAY_TOKEN,POST_PATH,{'content-type':'text/plain'}),415],[new Request(url+MAC_PATH,{headers:{authorization:bearer(env.WORK_BRIDGE_MAC_TOKEN)}}),426]]){
    assert.equal((await routeAuthorized(req,env)).status,status);
  }
  assert.equal((await routeAuthorized(post(),env)),null);
  assert.equal((await routeAuthorized(mac(),env)),null);
  assert.equal((await routeAuthorized(post(),{...env,WORK_BRIDGE_MAC_TOKEN:env.WORK_BRIDGE_RELAY_TOKEN})).status,503);
  assert.throws(()=>configFromEnv({WORK_BRIDGE_MAC_URL:'ws://example.invalid/connect',...env}));
  assert.throws(()=>configFromEnv({WORK_BRIDGE_MAC_URL:'wss://example.invalid/connect?token=x',...env}));
  assert.throws(()=>configFromEnv({WORK_BRIDGE_MAC_URL:'wss://user:pass@example.invalid/connect',...env}));
  assert.equal(configFromEnv({WORK_BRIDGE_MAC_URL:'wss://example.invalid/connect',...env}).url,'wss://example.invalid/connect');
});
test('strict base64url encrypted envelope and stream bounds',async()=>{
  assert.equal(envelope(packet),true);
  for(const bad of [{...packet,v:2},{...packet,iv:'a'.repeat(15)},{...packet,ct:'='},{...packet,ct:'b'.repeat(21)},{...packet,extra:'no'},['v'],null])assert.equal(envelope(bad),false);
  assert.equal(parseEnvelope(JSON.stringify({...packet,ct:'a'.repeat(MAX_BODY)})),null);
  assert.equal(parseEnvelope('not json'),null);
  const unread=new Response('abc',{headers:{'content-length':'100'}});
  await assert.rejects(boundedText(unread,5),/size/);
  const stream=new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(4));c.enqueue(new Uint8Array(4));c.close();}}));
  await assert.rejects(boundedText(stream,5),/size/);
});
test('offline, malformed HTTP, matching correlation, encrypted response and broker status',async()=>{
  const {core,connect}=fixture();
  const off=await core.fetch(post());assert.equal(off.status,503);assert.equal(off.headers.get('x-work-bridge-relay'),'offline');
  const ws=await connect();
  assert.equal((await core.fetch(post('not json'))).status,400);
  assert.equal((await core.fetch(post(packet,env.WORK_BRIDGE_RELAY_TOKEN,POST_PATH,{'content-length':String(MAX_BODY+1)}))).status,413);
  const result=core.fetch(post());
  await until(()=>ws.sent.length===1);
  const req=decode(ws);assert.deepEqual(req.envelope,packet);
  core.webSocketMessage(ws,JSON.stringify({type:'response',id:crypto.randomUUID(),status:200,envelope:other}));
  assert.equal(core.pending.size,1);
  core.webSocketMessage(ws,JSON.stringify({type:'response',id:req.id,status:200,envelope:other}));
  const r=await result;assert.equal(r.status,200);assert.deepEqual(await r.json(),other);
  const another=core.fetch(post());await until(()=>ws.sent.length===2);
  core.webSocketMessage(ws,JSON.stringify({type:'response',id:decode(ws).id,status:503}));
  const broker=await another;assert.equal(broker.status,503);assert.equal(broker.headers.get('x-work-bridge-relay'),null);assert.equal(await broker.text(),'');
});
test('4 in-flight cap, authenticated replacement, socket loss, timeout and stale reply',async()=>{
  const {core,connect}=fixture(1200);const ws=await connect();
  const requests=Array.from({length:4},()=>core.fetch(post()));
  await until(()=>ws.sent.length===4);
  const busy=await core.fetch(post());assert.equal(busy.status,429);assert.equal(busy.headers.get('x-work-bridge-relay'),'busy');
  const newWs=await connect();assert.equal(ws.readyState,3);
  for(const req of requests){const r=await req;assert.equal(r.status,503);assert.equal(r.headers.get('x-work-bridge-relay'),'offline');}
  const timed=core.fetch(post());await until(()=>newWs.sent.length===1);
  const old=decode(newWs);
  const t=await timed;assert.equal(t.status,504);assert.equal(t.headers.get('x-work-bridge-relay'),'timeout');
  core.webSocketMessage(newWs,JSON.stringify({type:'response',id:old.id,status:200,envelope:other}));assert.equal(core.pending.size,0);
  const interrupted=core.fetch(post());await until(()=>newWs.sent.length===2);
  core.webSocketClose(newWs);assert.equal((await interrupted).headers.get('x-work-bridge-relay'),'offline');
});
test('connector forwards once only to immutable loopback path; never forwards plaintext',async()=>{
  let calls=0;
  const request={type:'request',id:crypto.randomUUID(),envelope:packet};
  const success=await forwardPacket(request,{fetcher:async (dest,opts)=>{calls++;assert.equal(dest,BROKER_URL);assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');assert.deepEqual(JSON.parse(opts.body),packet);assert.equal(opts.headers.authorization,undefined);return json(other);}});
  assert.equal(calls,1);assert.deepEqual(success.envelope,other);
  const rejected=await forwardPacket(request,{fetcher:async()=>new Response('private local failure',{status:503})});
  assert.deepEqual(rejected,{type:'response',id:request.id,status:503});
  const plain=await forwardPacket(request,{fetcher:async()=>new Response('private text')});
  assert.deepEqual(plain,{type:'failure',id:request.id,reason:'bad_response'});
  const huge=await forwardPacket(request,{fetcher:async()=>new Response('x',{headers:{'content-length':String(MAX_BODY+1)}})});
  assert.equal(huge.reason,'bad_response');
  let tries=0;const offline=await forwardPacket(request,{fetcher:async()=>{tries++;throw Error('mock offline');}});
  assert.equal(offline.reason,'offline');assert.equal(tries,1);
  const timeout=await forwardPacket(request,{timeout:10,fetcher:async(_url,{signal})=>new Promise((_,reject)=>{signal.addEventListener('abort',()=>reject(Error('timeout')));setTimeout(()=>reject(Error('timeout')),30);})});
  assert.equal(timeout.reason,'timeout');
});
test('Mac socket session correlation, replay rejection and bounded active work',async()=>{
  const ws=new FakeSocket();let calls=0,ended=false;
  const session=new SocketSession(ws,{forward:async v=>{calls++;return {type:'response',id:v.id,status:200,envelope:other};},onEnd:()=>{ended=true;}});
  const frame={type:'request',id:crypto.randomUUID(),envelope:packet};
  await session.message(JSON.stringify(frame),false);
  assert.deepEqual(responseFrame(ws.sent[0]),{type:'response',id:frame.id,status:200,envelope:other});
  await session.message(JSON.stringify(frame),false);assert.equal(calls,1);assert.equal(ended,true);assert.equal(ws.readyState,3);
  const ws2=new FakeSocket();let aborted=0;
  const session2=new SocketSession(ws2,{forward:async(v,{signal})=>new Promise(resolve=>signal.addEventListener('abort',()=>{aborted++;resolve({type:'failure',id:v.id,reason:'offline'});}))});
  const work=Array.from({length:4},()=>session2.message(JSON.stringify({...frame,id:crypto.randomUUID()}),false));
  await session2.message(JSON.stringify({...frame,id:crypto.randomUUID()}),false);
  await Promise.all(work);assert.equal(aborted,4);assert.equal(ws2.sent.length,0);
});
test('WSS auth uses header only, max frame, no compression or redirects',()=>{
  let opts,endpoint;
  class FixtureWebSocket extends FakeSocket{constructor(u,o){super();endpoint=u;opts=o;}}
  const stop=startConnector({url:'wss://example.invalid/connect',token:env.WORK_BRIDGE_MAC_TOKEN,WebSocket:FixtureWebSocket});
  assert.equal(endpoint,'wss://example.invalid/connect');assert.equal(opts.headers.Authorization,bearer(env.WORK_BRIDGE_MAC_TOKEN));
  assert.equal(opts.maxPayload,MAX_FRAME);assert.equal(opts.perMessageDeflate,false);assert.equal(opts.followRedirects,false);assert.equal(opts.rejectUnauthorized,true);
  stop();
});
