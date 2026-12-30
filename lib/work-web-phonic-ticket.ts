import 'server-only';
import {createHash,randomBytes} from 'node:crypto';
import {sealWorkBridge,type BridgeConfig} from './work-web-bridge-server';
import {bridgeExact} from './work-web-bridge-contract';
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private','Pragma':'no-cache','X-Content-Type-Options':'nosniff'}});
export async function handlePhonicTicket(request:Request,config:BridgeConfig|null,authenticate:()=>Promise<{email:string;id:string}|null>,send:typeof fetch=fetch){
 if(!config)return reply({error:'Mac-verbinding niet beschikbaar.'},503);
 if(request.method!=='POST'||request.headers.get('origin')!==config.origin||request.headers.get('content-type')?.split(';')[0]!=='application/json'||request.headers.get('sec-fetch-site')==='cross-site')return reply({error:'Verzoek geweigerd.'},403);
 const user=await authenticate().catch(()=>null);if(!user||user.email!==config.owner||!user.id)return reply({error:'Verzoek geweigerd.'},401);
 // No account, config, voice, address, provider, or capability input from the
 // browser; only a deliberate empty ticket request after microphone consent.
 try{const length=request.headers.get('content-length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>64))return reply({error:'Ongeldig verzoek.'},400);const reader=request.body?.getReader();if(!reader)return reply({error:'Ongeldig verzoek.'},400);let total=0;const chunks:Uint8Array[]=[];try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>64){await reader.cancel();return reply({error:'Ongeldig verzoek.'},400);}chunks.push(value);}}finally{reader.releaseLock();}if(!bridgeExact(JSON.parse(Buffer.concat(chunks,total).toString('utf8')),[]))return reply({error:'Ongeldig verzoek.'},400);}catch{return reply({error:'Ongeldig verzoek.'},400);}
 const sessie=randomBytes(16).toString('hex'),key=randomBytes(32).toString('base64url'),ticket=randomBytes(32).toString('base64url'),ts=Date.now(),expires=ts+30_000;
 const envelope=sealWorkBridge(config.secret,'request',{id:randomBytes(16).toString('hex'),ts,owner:user.email,op:{capability:'phonic-live',sessie,key,expires}});
 const register=new URL(config.url);register.pathname='/voice/register';const url=new URL(config.url);url.protocol='wss:';url.pathname='/voice/web';
 try{const r=await send(register.href,{method:'POST',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json','Authorization':'Bearer '+config.token},body:JSON.stringify({sessie,ticketHash:createHash('sha256').update(ticket).digest('hex'),expires,envelope}),signal:AbortSignal.any([request.signal,AbortSignal.timeout(7000)])});if(!r.ok)return reply({error:r.status===429||r.status===409?'Sam voert al een gesprek.':'Mac-verbinding niet beschikbaar.'},r.status===429||r.status===409?429:503);const result=await r.json().catch(()=>null);if(!bridgeExact(result,['ok'])||result.ok!==true||Date.now()>=expires)return reply({error:'Mac-verbinding niet beschikbaar.'},503);}catch{return reply({error:'Mac-verbinding niet beschikbaar.'},503);}
 // Only single-use call credentials, never the existing Phonic or relay key.
 return reply({sessie,key,ticket,expires,url:url.href});
}
