import { DurableObject } from 'cloudflare:workers';
import {RelayCore,routeAuthorized} from './relay-core.mjs';
import {VoiceRelay,VOICE_PATHS,voiceAuthorized} from './voice-relay.mjs';
import {cleanPath} from './protocol.mjs';
export default {
  async fetch(request,env){
    const denied=await (VOICE_PATHS.includes(cleanPath(request))?voiceAuthorized(request,env):routeAuthorized(request,env));if(denied)return denied;
    const id=env.BRIDGE_RELAY.idFromName('single-local-broker-v1');
    return await env.BRIDGE_RELAY.get(id).fetch(request);
  },
};
export class WorkBridgeRelay extends DurableObject {
  constructor(ctx,env){super(ctx,env);this.core=new RelayCore(ctx,env);this.voice=new VoiceRelay(ctx,env,{mac:()=>this.core.mac()});}
  fetch(request){return VOICE_PATHS.includes(cleanPath(request))?this.voice.fetch(request):this.core.fetch(request);}
  webSocketMessage(ws,message){return this.voice.isVoice(ws)?this.voice.message(ws,message):this.core.webSocketMessage(ws,message);}
  webSocketClose(ws){this.voice.socketClosed(ws);this.core.webSocketClose(ws); }
  webSocketError(ws){this.voice.socketClosed(ws);this.core.webSocketError(ws); }
}
