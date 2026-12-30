import {pathToFileURL} from 'node:url';
import {VOICE_MAC,VOICE_MAX,voiceFrame,voiceOffer} from './voice-relay.mjs';
import {MAX_BODY,MAX_FRAME,MAX_INFLIGHT,BROKER_TIMEOUT,BROKER_URL,MAC_PATH,validToken,requestFrame,parseEnvelope,boundedText,isJson} from './protocol.mjs';

export function configFromEnv(env=process.env){
  const token=env.WORK_BRIDGE_MAC_TOKEN;
  if(!validToken(token))throw new Error('Mac token missing or invalid');
  let url;
  try{url=new URL(env.WORK_BRIDGE_MAC_URL);}catch{throw new Error('Mac WSS URL missing or invalid');}
  if(url.protocol!=='wss:'||url.pathname!==MAC_PATH||url.search||url.hash||url.username||url.password||!url.hostname)throw new Error('Mac WSS URL must end exactly in /connect');
  return {url:url.href,token};
}
function failFrame(id,reason){return {type:'failure',id,reason};}
export async function forwardPacket(frame,{fetcher=fetch,signal,timeout=BROKER_TIMEOUT}={}){
  // This is the only destination and path in the connector.
  const limit=AbortSignal.timeout(timeout);
  const control=signal?AbortSignal.any([signal,limit]):limit;
  try{
    const reply=await fetcher(BROKER_URL,{method:'POST',headers:{'content-type':'application/json','cache-control':'no-store'},body:JSON.stringify(frame.envelope),redirect:'error',cache:'no-store',signal:control});
    if(!Number.isInteger(reply.status)||reply.status<200||reply.status>599||reply.status===204||reply.status===205||reply.status===304)return failFrame(frame.id,'bad_response');
    let body;
    try{body=await boundedText(reply,MAX_BODY,control);}
    catch{if(limit.aborted)return failFrame(frame.id,'timeout');return failFrame(frame.id,'bad_response');}
    const packet=isJson(reply)?parseEnvelope(body):null;
    if(packet)return {type:'response',id:frame.id,status:reply.status,envelope:packet};
    // The local broker may reject an authenticated request with an empty or
    // generic HTTP error response. Never forward a plaintext body.
    if(reply.status>=400)return {type:'response',id:frame.id,status:reply.status};
    return failFrame(frame.id,'bad_response');
  }catch{return failFrame(frame.id,limit.aborted?'timeout':'offline');}
}

export class SocketSession {
  constructor(socket,{forward=forwardPacket,heartbeatMs=55_000,pongMs=18_000,onEnd=()=>{},onVoiceOffer=()=>{}}={}){
    this.socket=socket;this.forward=forward;this.heartbeatMs=heartbeatMs;this.pongMs=pongMs;this.onEnd=onEnd;this.onVoiceOffer=onVoiceOffer;
    this.active=new Map();this.seen=new Set();this.ended=false;this.pongTimer=undefined;this.heartbeat=undefined;
    socket.on('open',()=>this.startHeartbeat());
    socket.on('message',(data,isBinary)=>this.message(data,isBinary));
    socket.on('close',()=>this.end());
    socket.on('error',()=>{this.end();try{socket.terminate();}catch{}});
  }
  startHeartbeat(){
    this.heartbeat=setInterval(()=>{
      if(this.ended||this.socket.readyState!==1)return;
      if(this.pongTimer)return;
      try{
        this.socket.send('ping');
        this.pongTimer=setTimeout(()=>{this.end();try{this.socket.terminate();}catch{}},this.pongMs);
      }catch{this.end();try{this.socket.terminate();}catch{}}
    },this.heartbeatMs);
  }
  end(){
    if(this.ended)return;this.ended=true;clearInterval(this.heartbeat);clearTimeout(this.pongTimer);
    for(const controller of this.active.values())controller.abort();
    this.active.clear();this.seen.clear();this.onEnd();
  }
  invalid(){
    this.end();try{this.socket.close(1008,'invalid frame');}catch{}
  }
  send(v){
    if(this.ended||this.socket.readyState!==1)return;
    try{this.socket.send(JSON.stringify(v));}catch{this.end();try{this.socket.terminate();}catch{}}
  }
  async message(data,isBinary){
    if(this.ended)return;
    if(isBinary||typeof data!=='string'&&!Buffer.isBuffer(data)||Buffer.byteLength(data)>MAX_FRAME){this.invalid();return;}
    const text=typeof data==='string'?data:data.toString('utf8');
    if(text==='pong'){clearTimeout(this.pongTimer);this.pongTimer=undefined;return;}
    const offer=voiceOffer(text);if(offer){this.onVoiceOffer(offer);return;}
    const v=requestFrame(text);
    if(!v||this.seen.has(v.id)||this.active.size>=MAX_INFLIGHT){this.invalid();return;}
    this.seen.add(v.id);
    // Keep a small, bounded replay window as well as the broker's cryptographic
    // nonce verification. Nothing is retried or persisted across reconnects.
    if(this.seen.size>512)this.seen.delete(this.seen.values().next().value);
    const controller=new AbortController();this.active.set(v.id,controller);
    try{const result=await this.forward(v,{signal:controller.signal});if(!controller.signal.aborted)this.send(result);}
    catch{if(!controller.signal.aborted)this.send(failFrame(v.id,'offline'));}
    finally{this.active.delete(v.id);}
  }
}

// A second bounded socket only on an authenticated relay offer. The connector
// cannot decrypt audio, native auth envelope or control. Never proxy an input
// URL to the Mac, and do not open Phonic or a microphone here.
export const LOCAL_VOICE_URL='ws://127.0.0.1:47193/phonic-live/v1';
export function startVoicePipe({url,token,WebSocket,offer,onEnd=()=>{}}){
 let remote,local,ended=false,connectTimer,endTimer;const seq={client:0n,server:0n};
 const terminate=s=>{try{s?.terminate();}catch{}};
 const stop=()=>{if(ended)return;ended=true;clearTimeout(connectTimer);clearTimeout(endTimer);terminate(local);terminate(remote);onEnd();};
 const forward=(raw,isBinary,dir,peer)=>{if(ended)return;if(!isBinary||!peer||peer.readyState!==1||peer.bufferedAmount>2_000_000){stop();return;}const frame=voiceFrame(raw,dir,seq[dir]);if(!frame){stop();return;}seq[dir]++;try{peer.send(frame,{binary:true});}catch{stop();}};
 try{
  const target=new URL(url);if(target.protocol!=='wss:'||target.pathname!==MAC_PATH||target.search||target.hash){stop();return stop;}target.pathname=VOICE_MAC;
  remote=new WebSocket(target.href,{headers:{Authorization:'Bearer '+token,'X-Focus-Voice-Session':offer.sessie},maxPayload:VOICE_MAX,perMessageDeflate:false,handshakeTimeout:8000,followRedirects:false,rejectUnauthorized:true});
  remote.on('error',stop);remote.on('close',stop);remote.on('message',(data,binary)=>forward(data,binary,'client',local));
  connectTimer=setTimeout(stop,12_000);endTimer=setTimeout(stop,330_000);
  remote.on('open',()=>{if(ended)return;try{
   local=new WebSocket(LOCAL_VOICE_URL,{maxPayload:VOICE_MAX,perMessageDeflate:false,handshakeTimeout:5000,followRedirects:false});
   local.on('error',stop);local.on('close',stop);local.on('message',(data,binary)=>forward(data,binary,'server',remote));
   local.on('open',()=>{if(ended)return;clearTimeout(connectTimer);try{local.send(JSON.stringify({type:'auth',envelope:offer.envelope}));}catch{stop();}});
  }catch{stop();}});
 }catch{stop();}
 return stop;
}

export function startConnector({url,token,WebSocket}){
  let stopped=false,attempt=0,timer,socket,session,voice;
  const reconnect=()=>{
    if(stopped)return;
    const wait=Math.min(60_000,1_000*2**Math.min(attempt++,6))+Math.floor(Math.random()*1_000);
    clearTimeout(timer);timer=setTimeout(connect,wait);
  };
  const connect=()=>{
    if(stopped)return;
    try{
      socket=new WebSocket(url,{headers:{Authorization:'Bearer '+token},maxPayload:MAX_FRAME,perMessageDeflate:false,handshakeTimeout:12_000,followRedirects:false,rejectUnauthorized:true});
      session=new SocketSession(socket,{onEnd:()=>{voice?.();voice=null;reconnect();},onVoiceOffer:offer=>{if(voice)return;let ended=false;const finish=()=>{ended=true;voice=null;};const stop=startVoicePipe({url,token,WebSocket,offer,onEnd:finish});if(!ended)voice=stop;}});
      socket.on('open',()=>{attempt=0;});
    }catch{reconnect();}
  };
  connect();
  return ()=>{
    stopped=true;clearTimeout(timer);voice?.();voice=null;session?.end();
    try{socket?.terminate();}catch{}
  };
}
async function main(){
  const cfg=configFromEnv();
  const {default:WebSocket}=await import('ws');
  const stop=startConnector({...cfg,WebSocket});
  process.once('SIGINT',()=>{stop();process.exitCode=0;});
  process.once('SIGTERM',()=>{stop();process.exitCode=0;});
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
  main().catch(()=>{process.stderr.write('Work Bridge connector configuration unavailable.\n');process.exitCode=1;});
}
