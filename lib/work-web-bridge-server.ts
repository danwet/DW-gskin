import 'server-only';
import {createCipheriv,createDecipheriv,hkdfSync,randomBytes} from 'node:crypto';
import {bridgeExact,bridgeText,readWorkBridgeOp,readWorkBridgeStatus,leesWorkBridgeKaartHint,leesBridgeWerkrit,geldigeWebcamId,type WorkBridgeOp} from './work-web-bridge-contract';
const MAX_WIRE=4_200_000, MAX_BODY=665_000, MAX_RAW=2_000_000;
const aad=(dir:string)=>Buffer.from('focus-web-hermes-v1:'+dir);
const key=(secret:Buffer,dir:string)=>Buffer.from(hkdfSync('sha256',secret,Buffer.from('focus-web-hermes-v1'),Buffer.from(dir),32));
export function sealWorkBridge(secret:Buffer,dir:'request'|'response',body:unknown){
 const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(secret,dir),iv);c.setAAD(aad(dir));
 return {v:1,iv:iv.toString('base64url'),ct:Buffer.concat([c.update(JSON.stringify(body),'utf8'),c.final(),c.getAuthTag()]).toString('base64url')};
}
export function openWorkBridge(secret:Buffer,dir:'request'|'response',packet:unknown){
 if(!bridgeExact(packet,['v','iv','ct'])||packet.v!==1||typeof packet.iv!=='string'||typeof packet.ct!=='string'||!/^[A-Za-z0-9_-]{16}$/.test(packet.iv)||!/^[A-Za-z0-9_-]+$/.test(packet.ct)||packet.ct.length>MAX_WIRE)throw Error('packet');
 const iv=Buffer.from(packet.iv,'base64url'),ct=Buffer.from(packet.ct,'base64url');if(iv.length!==12||ct.length<17||ct.length>MAX_WIRE)throw Error('packet');
 const d=createDecipheriv('aes-256-gcm',key(secret,dir),iv);d.setAAD(aad(dir));d.setAuthTag(ct.subarray(-16));return JSON.parse(Buffer.concat([d.update(ct.subarray(0,-16)),d.final()]).toString('utf8'));
}
async function boundedJson(stream:ReadableStream<Uint8Array>|null,max:number):Promise<unknown>{
 if(!stream)throw Error('body');const reader=stream.getReader();const parts:Uint8Array[]=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max){await reader.cancel();throw Error('size');}parts.push(value);}}
 finally{reader.releaseLock();}
 return JSON.parse(Buffer.concat(parts,total).toString('utf8'));
}
export type BridgeConfig={origin:string;owner:string;url:string;token:string;secret:Buffer};
export function workBridgeConfig(env=process.env):BridgeConfig|null{
 if(env.WORK_BRIDGE_ENABLED!=='1')return null;
 const origin=env.WORK_BRIDGE_ORIGIN,owner=env.WORK_BRIDGE_OWNER,url=env.WORK_BRIDGE_URL,token=env.WORK_BRIDGE_RELAY_TOKEN,secret=env.WORK_BRIDGE_SECRET;
 if(!origin||!owner||owner!==owner.toLowerCase().trim()||!/^\S+@\S+\.\S+$/.test(owner)||!url||!token||!secret||! /^[A-Fa-f0-9]{64}$/.test(secret)||! /^[A-Za-z0-9_-]{40,128}$/.test(token))return null;
 try{const u=new URL(url),o=new URL(origin);if(u.protocol!=='https:'||!u.hostname.endsWith('.workers.dev')||u.pathname!=='/work-bridge/v1'||u.username||u.password||u.search||u.hash||u.port||o.protocol!=='https:'||o.origin!==origin)return null;}catch{return null;}
 return {origin,owner,url,token,secret:Buffer.from(secret,'hex')};
}
function base64(v:unknown,max:number){return typeof v==='string'&&v.length<=Math.ceil(max/3)*4&&/^[A-Za-z0-9+/]+={0,2}$/.test(v)&&Buffer.from(v,'base64').length<=max;}
// The owner-authenticated Mac returns only public Windy catalog metadata.
// A forged relay result must not turn a popup into an arbitrary URL loader.
const windyError=new Set(['Focus-account niet bevestigd.','Windy-toegang geweigerd.','Ongeldig kaartgebied.','Ongeldige webcam.','Windy wordt al opgehaald. Probeer zo opnieuw.','Windy-opvraging begrensd. Wacht even.','Windy is niet beschikbaar.','Windy-opvraging geweigerd.','Voeg je Windy-sleutel toe op de Mac.','Windy reageert niet.','Windy weigert de sleutel of de toegang.','Windy-antwoord te groot.','Windy gaf een ongeldig antwoord.','Windy gaf een ongeldig kaartantwoord.','Deze openbare webcam is niet beschikbaar.','Webcamtitel niet beschikbaar.','Windy-weblink niet beschikbaar.','Windy geeft geen gratis preview voor deze webcam.','Kies eerst een individuele webcam op de kaart.']);
const finite=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
function windyUrl(v:unknown,id:string,image:boolean){
 if(typeof v!=='string'||v.length>2500)return false;try{const u=new URL(v),parts=u.pathname.split('/').filter(Boolean);if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash)return false;
 return image?u.hostname==='images-webcams.windy.com'&&parts.includes(id)&&['preview','thumbnail','icon'].some(k=>parts.includes(k)):['www.windy.com','windy.com','webcams.windy.com'].includes(u.hostname)&&parts.some((p,i)=>p==='webcams'&&parts[i+1]===id);
 }catch{return false;}
}
function validatedResult(op:WorkBridgeOp,v:unknown){
 if(op.capability==='webcam-status')return bridgeExact(v,['configured'])&&typeof v.configured==='boolean'?v:null;
 if(op.capability==='webcam-clusters'||op.capability==='webcam-detail'){
  if(bridgeExact(v,['error'])&&typeof v.error==='string'&&windyError.has(v.error))return v;
  if(op.capability==='webcam-clusters'){
   if(!(bridgeExact(v,['punten','tijd'])||(bridgeExact(v,['punten','tijd','status'])&&v.status==='Zoom verder in om webcams te tonen.'))||!finite(v.tijd,Date.now()-120000,Date.now()+10000)||!Array.isArray(v.punten)||v.punten.length>256||('status' in v&&v.punten.length!==0))return null;
   const ids=new Set<string>();return v.punten.every(p=>bridgeExact(p,['id','lat','lon','label','clusterSize'])&&geldigeWebcamId(p.id)&&!ids.has(p.id)&&!!ids.add(p.id)&&finite(p.lat,op.southLat-.0001,op.northLat+.0001)&&finite(p.lon,op.westLon-.0001,op.eastLon+.0001)&&bridgeText(p.label,140)&&finite(p.clusterSize,1,200000)&&Number.isInteger(p.clusterSize))?v:null;
  }
  return bridgeExact(v,['id','label','previewUrl','detailUrl','width','height','lastUpdatedOn','expiresAt'])&&v.id===op.id&&bridgeText(v.label,140)&&windyUrl(v.previewUrl,op.id,true)&&windyUrl(v.detailUrl,op.id,false)&&finite(v.width,1,1024)&&Number.isInteger(v.width)&&finite(v.height,1,1024)&&Number.isInteger(v.height)&&typeof v.lastUpdatedOn==='string'&&v.lastUpdatedOn.length<=40&&/^[0-9T:Z+.-]*$/.test(v.lastUpdatedOn)&&finite(v.expiresAt,Date.now(),Date.now()+490000)?v:null;
 }

 if(op.capability==='status')return readWorkBridgeStatus(v);
 if(op.capability==='werkrit-lezen'||op.capability==='werkrit-opslaan'){if(!bridgeExact(v,['schema','ingesteld'])||typeof v.ingesteld!=='boolean')return null;const schema=v.schema===null?null:leesBridgeWerkrit(v.schema);if(v.schema!==null&&!schema||!v.ingesteld&&schema)return null;if(op.capability==='werkrit-opslaan'&&(!v.ingesteld||JSON.stringify(op.schema)!==JSON.stringify(schema)))return null;return {schema,ingesteld:v.ingesteld};}
 if(op.capability==='voice-session')return bridgeExact(v,['actief'])&&typeof v.actief==='boolean'?v:null;
 if(op.capability==='mac-locatie')return bridgeExact(v,['lat','lon','tijd'])&&typeof v.lat==='number'&&Number.isFinite(v.lat)&&Math.abs(v.lat)<=90&&Math.abs(v.lat-Math.round(v.lat*100)/100)<1e-10&&typeof v.lon==='number'&&Number.isFinite(v.lon)&&Math.abs(v.lon)<=180&&Math.abs(v.lon-Math.round(v.lon*100)/100)<1e-10&&typeof v.tijd==='number'&&Number.isFinite(v.tijd)&&Math.abs(v.tijd-Date.now())<900000?v:null;
 if(op.capability==='kaart-laag')return bridgeExact(v,['tijd','layer','bytes'])&&v.layer===op.layer&&typeof v.tijd==='number'&&Number.isFinite(v.tijd)&&Math.abs(v.tijd-Date.now())<600000&&base64(v.bytes,MAX_RAW)?v:null;
 if(op.capability==='hermes'||op.capability==='hermes-audio'){
  const fields=op.capability==='hermes-audio'?['vraag','antwoord']:['antwoord'];
  if(!v||typeof v!=='object'||Array.isArray(v))return null;
  const keys=[...fields,...(Object.hasOwn(v,'audio')?['audio']:[]),...(Object.hasOwn(v,'kaart')?['kaart']:[])];
  if(!bridgeExact(v,keys)||!bridgeText(v.antwoord,4000)||op.capability==='hermes-audio'&&!bridgeText(v.vraag,2400))return null;
  if('audio' in v&&(op.spraak===false||!bridgeExact(v.audio,['mime','base64'])||v.audio.mime!=='audio/wav'||!base64(v.audio.base64,MAX_RAW)))return null;
  if('kaart' in v&&!leesWorkBridgeKaartHint(v.kaart))return null;
  return v;
 }
 if(op.capability==='route')return bridgeExact(v,['tijd','minuten','lijn'])&&typeof v.tijd==='number'&&Math.abs(v.tijd-Date.now())<600000&&typeof v.minuten==='number'&&v.minuten>=1&&v.minuten<=360&&Array.isArray(v.lijn)&&v.lijn.length>=2&&v.lijn.length<=16384&&v.lijn.every(p=>Array.isArray(p)&&p.length===2&&typeof p[0]==='number'&&Number.isFinite(p[0])&&Math.abs(p[0])<=180&&typeof p[1]==='number'&&Number.isFinite(p[1])&&Math.abs(p[1])<=90)?v:null;
 return null;
}
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private','Pragma':'no-cache','X-Content-Type-Options':'nosniff'}});
const offline=()=>reply({error:'Mac-verbinding niet beschikbaar.',code:'offline'},503);
export async function handleWorkBridge(request:Request,config:BridgeConfig|null,authenticate:()=>Promise<{email:string;id:string}|null>,send:typeof fetch=fetch){
 if(!config)return offline();
 if(request.method!=='POST'||request.headers.get('origin')!==config.origin||request.headers.get('content-type')?.split(';')[0]!=='application/json'||request.headers.get('sec-fetch-site')==='cross-site')return reply({error:'Verzoek geweigerd.'},403);
 const user=await authenticate().catch(()=>null);if(!user||user.email!==config.owner||!user.id)return reply({error:'Verzoek geweigerd.'},401);
 let op:WorkBridgeOp|null;try{op=readWorkBridgeOp(await boundedJson(request.body,MAX_BODY));}catch{return reply({error:'Ongeldig verzoek.'},400);}if(!op)return reply({error:'Ongeldig verzoek.'},400);
 if(op.capability==='hermes-audio'){const b=Buffer.from(op.audio.base64,'base64');if(b.length<46||b.length>480044||b.toString('base64')!==op.audio.base64||b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,16)!=='WAVEfmt '||b.readUInt32LE(4)!==b.length-8||b.readUInt32LE(16)!==16||b.readUInt16LE(20)!==1||b.readUInt16LE(22)!==1||b.readUInt32LE(24)!==16000||b.readUInt32LE(28)!==32000||b.readUInt16LE(32)!==2||b.readUInt16LE(34)!==16||b.toString('ascii',36,40)!=='data'||b.readUInt32LE(40)!==b.length-44||(b.length-44)%2!==0)return reply({error:'Ongeldige audio.'},400);}
 const id=randomBytes(16).toString('hex'),body=sealWorkBridge(config.secret,'request',{id,ts:Date.now(),owner:user.email,op});
 try{
  const timeout=op.capability==='status'||op.capability==='voice-session'?7000:(op.capability==='hermes'||op.capability==='hermes-audio')?155000:25000;
  const result=await send(config.url,{method:'POST',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json','Authorization':'Bearer '+config.token,'User-Agent':'Focus-WorkBridge/1.0'},body:JSON.stringify(body),signal:AbortSignal.any([request.signal,AbortSignal.timeout(timeout)])});
  if(result.headers.get('X-Work-Bridge-Relay')==='offline')return offline();
  if(result.headers.get('X-Work-Bridge-Relay')==='timeout')return reply({error:'Mac-actie duurde te lang.',code:'timeout'},504);
  if(!result.ok)return reply({error:'Mac-actie niet beschikbaar.',code:result.status===503?'capability_unavailable':'request_failed'},[429,503,504].includes(result.status)?result.status:502);
  const packet=await boundedJson(result.body,MAX_WIRE),clear=openWorkBridge(config.secret,'response',packet);
  if(!bridgeExact(clear,['id','resultaat'])||clear.id!==id)return reply({error:'Ongeldig Mac-antwoord.'},502);
  const safe=validatedResult(op,clear.resultaat);return safe?reply({resultaat:safe}):reply({error:'Ongeldig Mac-antwoord.'},502);
 }catch{return offline();}
}

// Private backend-to-Mac capability. Intentionally NOT in readWorkBridgeOp or
// validatedResult: the general browser-facing bridge can never request it.
export type MemoGrantResult={ok:true;grant:string}|{ok:false;code:'mac-offline'|'not-connected'|'forbidden'};
export function memoBrowserOrigin(request:Request,config:BridgeConfig|null,owner:string):boolean{
 if(!config||owner!==config.owner||new URL(request.url).origin!==config.origin||!['GET','PATCH'].includes(request.method))return false;
 const origin=request.headers.get('origin'),site=request.headers.get('sec-fetch-site');
 if(site&&site!=='same-origin')return false;
 return origin?origin===config.origin:request.method==='GET'&&site==='same-origin';
}
export async function serverMemoGrant(request:Request,config:BridgeConfig|null,owner:string,send:typeof fetch=fetch):Promise<MemoGrantResult>{
 if(!config)return {ok:false,code:'mac-offline'};
 if(!memoBrowserOrigin(request,config,owner))return {ok:false,code:'forbidden'};
 const id=randomBytes(16).toString('hex'),body=sealWorkBridge(config.secret,'request',{id,ts:Date.now(),owner,op:{capability:'memo-grant'}});
 try{
  const r=await send(config.url,{method:'POST',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json','Authorization':'Bearer '+config.token,'User-Agent':'Focus-WorkBridge/1.0'},body:JSON.stringify(body),signal:AbortSignal.any([request.signal,AbortSignal.timeout(12000)])});
  if(!r.ok||r.headers.get('X-Work-Bridge-Relay')==='offline'||r.headers.get('X-Work-Bridge-Relay')==='timeout')return {ok:false,code:'mac-offline'};
  const v=openWorkBridge(config.secret,'response',await boundedJson(r.body,60000));
  if(!bridgeExact(v,['id','resultaat'])||v.id!==id)return {ok:false,code:'mac-offline'};
  const res=v.resultaat;
  if(bridgeExact(res,['connected'])&&res.connected===false)return {ok:false,code:'not-connected'};
  if(bridgeExact(res,['connected','grant'])&&res.connected===true&&typeof res.grant==='string'&&res.grant.length<=30000&&/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$/.test(res.grant))return {ok:true,grant:res.grant};
  return {ok:false,code:'mac-offline'};
 }catch{return {ok:false,code:'mac-offline'};}
}
