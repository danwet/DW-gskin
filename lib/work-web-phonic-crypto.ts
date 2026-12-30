/** Per-call browser/Mac AEAD only. The relay sees opaque bounded binary frames. */
export type PhonicLiveTicket={sessie:string;key:string;ticket:string;expires:number;url:string};
const b64url=/^[A-Za-z0-9_-]{43}$/;
export function leesPhonicLiveTicket(v:unknown,nu=Date.now()):PhonicLiveTicket|null{
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join(',')!=='expires,key,sessie,ticket,url')return null;
 const a=v as PhonicLiveTicket;
 if(typeof a.sessie!=='string'||!/^[a-f0-9]{32}$/.test(a.sessie)||typeof a.key!=='string'||!b64url.test(a.key)||typeof a.ticket!=='string'||!b64url.test(a.ticket)||!Number.isSafeInteger(a.expires)||a.expires<=nu||a.expires>nu+60000||typeof a.url!=='string')return null;
 try{const u=new URL(a.url);if(u.protocol!=='wss:'||!u.hostname.endsWith('.workers.dev')||u.pathname!=='/voice/web'||u.username||u.password||u.port||u.search||u.hash)return null;}catch{return null;}
 return a;
}
const utf=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const MAX_PCM=500_000,MAX_CONTROL=2048,MAX_SEQ=BigInt("0xffffffffffffffff");
type Direction='client'|'server';
function nonce(dir:Direction,seq:bigint){
 const n=new Uint8Array(12);n.set(utf.encode(dir==='client'?'CLNT':'SRVR'));new DataView(n.buffer).setBigUint64(4,seq);return n;
}
function header(t:number,seq:bigint){const b=new Uint8Array(9);b[0]=t;new DataView(b.buffer).setBigUint64(1,seq);return b;}
function aad(sessie:string,dir:Direction,h:Uint8Array){const prefix=utf.encode('focus-phonic-live-v1:'+sessie+':'+dir),a=new Uint8Array(prefix.length+h.length);a.set(prefix);a.set(h,prefix.length);return a;}
export async function phonicLiveKey(raw:string){
 if(!b64url.test(raw))throw Error('ticket');
 const bytes=Uint8Array.from(atob(raw.replace(/-/g,'+').replace(/_/g,'/')+'='),c=>c.charCodeAt(0));
 if(bytes.length!==32)throw Error('ticket');
 try{return await crypto.subtle.importKey('raw',bytes,{name:'AES-GCM'},false,['encrypt','decrypt']);}finally{bytes.fill(0);}
}
export type PhonicLivePacket={type:1;audio:ArrayBuffer}|{type:2;control:Record<string,unknown>};
export function phonicLiveCipher(key:CryptoKey,sessie:string,sendDir:Direction='client'){
 if(!/^[a-f0-9]{32}$/.test(sessie))throw Error('session');
 let send=BigInt(0),receive=BigInt(0);const receiveDir=sendDir==='client'?'server':'client';
 // The caller serializes each direction. Never share one cipher across calls.
 let sending=false,receiving=false;
 return {
  async seal(packet:PhonicLivePacket):Promise<ArrayBuffer>{
   if(sending||send>MAX_SEQ)throw Error('sequence');sending=true;
   try{
    const body=packet.type===1?new Uint8Array(packet.audio):utf.encode(JSON.stringify(packet.control));
    if(packet.type===1?body.length===0||body.length%2!==0||(sendDir==='client'?body.length!==640:body.length>MAX_PCM):body.length===0||body.length>MAX_CONTROL)throw Error('frame');
    const h=header(packet.type,send),encoded=await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce(sendDir,send),additionalData:aad(sessie,sendDir,h),tagLength:128},key,body);
    send++;const wire=new Uint8Array(9+encoded.byteLength);wire.set(h);wire.set(new Uint8Array(encoded),9);return wire.buffer;
   }finally{sending=false;}
  },
  async open(wire:ArrayBuffer):Promise<PhonicLivePacket>{
   if(receiving||receive>MAX_SEQ||wire.byteLength<26||wire.byteLength>MAX_PCM+25)throw Error('frame');receiving=true;
   try{
    const type=new DataView(wire).getUint8(0),seq=new DataView(wire).getBigUint64(1),h=new Uint8Array(wire.slice(0,9)),size=wire.byteLength-25;
    if(seq!==receive||type!==1&&type!==2||type===1&&(size%2!==0||size===0||(receiveDir==='client'?size!==640:size>MAX_PCM))||type===2&&(size===0||size>MAX_CONTROL))throw Error('sequence');
    const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:nonce(receiveDir,seq),additionalData:aad(sessie,receiveDir,h),tagLength:128},key,wire.slice(9));
    receive++;if(type===1)return {type:1,audio:clear};
    const control=JSON.parse(decoder.decode(clear));if(!control||typeof control!=='object'||Array.isArray(control))throw Error('control');
    return {type:2,control};
   }finally{receiving=false;}
  }
 };
}
