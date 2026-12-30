export const MAX_BODY = 4_200_000;
export const MAX_FRAME = MAX_BODY + 256;
export const MAX_INFLIGHT = 4;
export const RELAY_TIMEOUT = 145_000;
export const BROKER_TIMEOUT = 142_000;
export const BROKER_URL = 'http://127.0.0.1:47192/work-bridge/v1';
export const POST_PATH = '/work-bridge/v1';
export const MAC_PATH = '/connect';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
export const size = value => encoder.encode(value).byteLength;
export const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
const alphabet = /^[A-Za-z0-9_-]+$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const validId = id => typeof id === 'string' && uuid.test(id);
export function envelope(value) {
  // Broker uses unpadded base64url, AES-GCM 12-byte nonce and 16-byte tag.
  if (!exact(value, ['v','iv','ct']) || value.v !== 1 || typeof value.iv !== 'string' ||
      value.iv.length !== 16 || !alphabet.test(value.iv) ||
      typeof value.ct !== 'string' || value.ct.length < 22 || value.ct.length > MAX_BODY ||
      value.ct.length % 4 === 1 || !alphabet.test(value.ct)) return false;
  return size(JSON.stringify(value)) <= MAX_BODY;
}
export function parseEnvelope(text) {
  if (typeof text !== 'string' || size(text) > MAX_BODY) return null;
  try { const v = JSON.parse(text); return envelope(v) ? v : null; } catch { return null; }
}
export function requestFrame(text) {
  if (typeof text !== 'string' || size(text) > MAX_FRAME) return null;
  try { const v=JSON.parse(text); return exact(v,['type','id','envelope'])&&v.type==='request'&&validId(v.id)&&envelope(v.envelope)?v:null; } catch { return null; }
}
export function responseFrame(text) {
  if (typeof text !== 'string' || size(text) > MAX_FRAME) return null;
  try {
    const v=JSON.parse(text);
    if (!object(v)||!validId(v.id)) return null;
    if (exact(v,['type','id','reason'])&&v.type==='failure'&&['offline','timeout','bad_response'].includes(v.reason)) return v;
    if (v.type!=='response'||!Number.isInteger(v.status)||v.status<200||v.status>599||
      v.status===204||v.status===205||v.status===304) return null;
    if (exact(v,['type','id','status','envelope'])&&envelope(v.envelope)) return v;
    if (exact(v,['type','id','status'])&&v.status>=400) return v;
    return null;
  } catch { return null; }
}
export function validToken(token) {
  return typeof token==='string' && token.length>=32 && token.length<=256 && /^[A-Za-z0-9_-]+$/.test(token);
}
export function tokensConfigured(env) {
  return validToken(env.WORK_BRIDGE_RELAY_TOKEN)&&validToken(env.WORK_BRIDGE_MAC_TOKEN)&&env.WORK_BRIDGE_RELAY_TOKEN!==env.WORK_BRIDGE_MAC_TOKEN;
}
export async function authorized(request, token) {
  const value=request.headers.get('authorization');
  if (!validToken(token)||!value||value.length>263||!value.startsWith('Bearer '))return false;
  const supplied=value.slice(7); if(!validToken(supplied))return false;
  const [a,b]=await Promise.all([crypto.subtle.digest('SHA-256',encoder.encode(supplied)),crypto.subtle.digest('SHA-256',encoder.encode(token))]);
  let difference=0; const u=new Uint8Array(a),v=new Uint8Array(b);
  for(let i=0;i<u.length;i++)difference|=u[i]^v[i];
  return difference===0;
}
export async function boundedText(message, limit=MAX_BODY, signal) {
  const length=message.headers.get('content-length');
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>limit))throw new Error('size');
  if(!message.body)return '';
  const reader=message.body.getReader();
  const bytes=new Uint8Array(limit);let total=0;
  const abort=()=>{void reader.cancel().catch(()=>{});};
  try {
    if(signal?.aborted)throw new Error('abort');
    signal?.addEventListener('abort',abort,{once:true});
    for(;;){
      const {done,value}=await reader.read();
      if(signal?.aborted)throw new Error('abort');
      if(done)break;
      if(total+value.byteLength>limit){void reader.cancel().catch(()=>{});throw new Error('size');}
      bytes.set(value,total);total+=value.byteLength;
    }
    return decoder.decode(bytes.subarray(0,total));
  } finally {signal?.removeEventListener('abort',abort);try{reader.releaseLock();}catch{}}

}
export function isJson(request) {
  return /^application\/json(?:\s*;\s*charset\s*=\s*utf-8)?$/i.test(request.headers.get('content-type')||'');
}
export function cleanPath(request) {
  const url=new URL(request.url);
  return url.search||url.hash ? null : url.pathname;
}
export function relayError(reason,status) {
  return new Response(null,{status,headers:{'cache-control':'no-store','x-work-bridge-relay':reason}});
}
export function response(status, data=null) {
  return new Response(data===null?null:JSON.stringify(data),{status,headers:{'cache-control':'no-store',...(data===null?{}:{'content-type':'application/json; charset=utf-8'})}});
}
