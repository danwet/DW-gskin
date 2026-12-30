import { DurableObject } from 'cloudflare:workers';
import {RelayCore,routeAuthorized} from './relay-core.mjs';
export default {
  async fetch(request,env){
    const denied=await routeAuthorized(request,env);if(denied)return denied;
    const id=env.BRIDGE_RELAY.idFromName('single-local-broker-v1');
    return await env.BRIDGE_RELAY.get(id).fetch(request);
  },
};
export class WorkBridgeRelay extends DurableObject {
  constructor(ctx,env){super(ctx,env);this.core=new RelayCore(ctx,env);}
  fetch(request){return this.core.fetch(request);}
  webSocketMessage(ws,message){this.core.webSocketMessage(ws,message);}
  webSocketClose(ws){this.core.webSocketClose(ws);}
  webSocketError(ws){this.core.webSocketError(ws);}
}
