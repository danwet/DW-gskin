import {MAX_INFLIGHT,RELAY_TIMEOUT,POST_PATH,MAC_PATH,authorized,tokensConfigured,boundedText,parseEnvelope,responseFrame,isJson,cleanPath,relayError,response} from './protocol.mjs';

export async function routeAuthorized(request,env) {
  if(!tokensConfigured(env))return response(503);
  const path=cleanPath(request);
  if(path!==POST_PATH&&path!==MAC_PATH)return response(404);
  if(request.method!==(path===POST_PATH?'POST':'GET'))return response(405);
  if(!await authorized(request,path===POST_PATH?env.WORK_BRIDGE_RELAY_TOKEN:env.WORK_BRIDGE_MAC_TOKEN))return response(401);
  if(path===MAC_PATH){
    if(request.headers.get('upgrade')?.toLowerCase()!=='websocket')return response(426);
  }else if(!isJson(request))return response(415);
  return null;
}

// Pure, injectable core; Worker runtime supplies hibernation WebSocket pairs.
// No rows, plaintext, envelope or pending requests are written to storage.
export class RelayCore {
  constructor(ctx, env, {makePair=()=>new WebSocketPair(), makeUpgrade=client=>new Response(null,{status:101,webSocket:client}), timeout=RELAY_TIMEOUT, enableHeartbeat=true}={}) {
    this.ctx=ctx;this.env=env;this.makePair=makePair;this.makeUpgrade=makeUpgrade;this.timeout=timeout;
    this.pending=new Map();this.reading=0;
    if(enableHeartbeat)ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping','pong'));
  }
  mac(){return this.ctx.getWebSockets('mac').find(s=>s.readyState===1);}
  async fetch(request){
    const denied=await routeAuthorized(request,this.env);if(denied)return denied;
    if(cleanPath(request)===MAC_PATH){
      // A newly authenticated reconnect replaces any stale transport. Pending
      // callers fail immediately; no packet is delivered a second time.
      for(const old of this.ctx.getWebSockets('mac')){
        this.failSocket(old);try{old.close(1000,'replaced');}catch{}
      }
      const pair=this.makePair(),client=pair[0],server=pair[1];
      this.ctx.acceptWebSocket(server,['mac']);return this.makeUpgrade(client);
    }
    if(!this.mac())return relayError('offline',503);
    if(this.reading+this.pending.size>=MAX_INFLIGHT)return relayError('busy',429);
    this.reading++;
    let packet;
    try{packet=parseEnvelope(await boundedText(request,undefined,AbortSignal.timeout(this.timeout)));}
    catch(e){return response(e?.message==='size'?413:400);}
    finally{this.reading--;}
    if(!packet)return response(400);
    const socket=this.mac();
    if(!socket)return relayError('offline',503);
    if(this.reading+this.pending.size>=MAX_INFLIGHT)return relayError('busy',429);
    const id=crypto.randomUUID();
    return new Promise(resolve=>{
      const finish=result=>{
        const entry=this.pending.get(id);
        if(!entry)return;
        this.pending.delete(id);clearTimeout(entry.timer);
        request.signal?.removeEventListener('abort',entry.abort);
        resolve(result);
      };
      const abort=()=>finish(relayError('offline',503));
      const timer=setTimeout(()=>finish(relayError('timeout',504)),this.timeout);
      this.pending.set(id,{socket,finish,timer,abort});
      if(request.signal?.aborted){abort();return;}
      request.signal?.addEventListener('abort',abort,{once:true});
      try{socket.send(JSON.stringify({type:'request',id,envelope:packet}));}
      catch{finish(relayError('offline',503));}
    });
  }
  webSocketMessage(socket,message){
    if(typeof message!=='string'){this.failSocket(socket);try{socket.close(1008,'invalid frame');}catch{}return;}
    // Hibernation automatically handles heartbeat ping without awakening this
    // object; accept it here too for runtimes without auto-response in fixtures.
    if(message==='ping'){try{socket.send('pong');}catch{}return;}
    const v=responseFrame(message);
    if(!v){this.failSocket(socket);try{socket.close(1008,'invalid frame');}catch{}return;}
    const pending=this.pending.get(v.id);
    // Expired or unrelated UUIDs cannot satisfy any request.
    if(!pending||pending.socket!==socket)return;
    if(v.type==='failure'){
      pending.finish(v.reason==='timeout'?relayError('timeout',504):v.reason==='offline'?relayError('offline',503):relayError('bad_response',502));return;
    }
    pending.finish(response(v.status,v.envelope??null));
  }
  failSocket(socket){for(const p of this.pending.values())if(p.socket===socket)p.finish(relayError('offline',503));}
  webSocketClose(socket){this.failSocket(socket);}
  webSocketError(socket){this.failSocket(socket);}
}
