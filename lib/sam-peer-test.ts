// One-time diagnostic: WebRTC data channel only, no microphone, media, STUN/TURN or stored pairing.
const enc=new TextEncoder(),dec=new TextDecoder();
const publicOrigin='https://dw-gskin.vercel.app';
const b64=(buffer:ArrayBuffer|Uint8Array)=>btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const un64=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
export function nieuwPeerTestCode(){return b64(crypto.getRandomValues(new Uint8Array(16)))}
export async function peerTestKeys(code:string){
 if(!/^[A-Za-z0-9_-]{22}$/.test(code)||b64(un64(code))!==code)throw Error('Ongeldige testcode.');
 const raw=await crypto.subtle.importKey('raw',un64(code),'HKDF',false,['deriveBits','deriveKey']);
 const params=(label:string)=>({name:'HKDF',hash:'SHA-256',salt:enc.encode('focus-peer-test-v1'),info:enc.encode(label)});
 const room=b64(await crypto.subtle.deriveBits(params('room'),raw,256));
 const key=await crypto.subtle.deriveKey(params('signal'),raw,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);return {room,key};
}
export async function sealPeerTest(key:CryptoKey,room:string,role:'mac'|'phone',sdp:string){
 if(!sdp||sdp.length>15000)throw Error('Testsignaal te groot.');const iv=crypto.getRandomValues(new Uint8Array(12));
 const box=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(`focus-peer-test-v1|${room}|${role}`)},key,enc.encode(sdp)));
 const merged=new Uint8Array(iv.length+box.length);merged.set(iv);merged.set(box,iv.length);return b64(merged);
}
export async function openPeerTest(key:CryptoKey,room:string,role:'mac'|'phone',box:string){
 if(box.length>23000||!/^[-_A-Za-z0-9]+$/.test(box))throw Error('Ongeldig testsignaal.');const raw=un64(box);if(raw.length<29)throw Error('Ongeldig testsignaal.');
 return dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:raw.slice(0,12),additionalData:enc.encode(`focus-peer-test-v1|${room}|${role}`)},key,raw.slice(12)));
}
export function startPeerTest(role:'mac'|'phone',code:string,signal:AbortSignal,status:(text:string)=>void){
 let ws:WebSocket|undefined,pc:RTCPeerConnection|undefined,dc:RTCDataChannel|undefined,done=false,paired=false;let finishTimer:ReturnType<typeof setTimeout>|undefined;
 const close=()=>{clearTimeout(timer);clearTimeout(finishTimer);try{dc?.close()}catch{}try{pc?.close()}catch{}try{ws?.close()}catch{}signal.removeEventListener('abort',cancel)};
 const finish=(text:string)=>{if(done)return;done=true;status(text);close()};const cancel=()=>{done=true;close()};
 const timer=setTimeout(()=>finish(paired?'Rechtstreekse WebRTC-ping niet gelukt. Geen audio verzonden.':'Testsignalen niet gekoppeld; Vercel heeft mogelijk twee verschillende instanties gekozen.'),85000);
 signal.addEventListener('abort',cancel,{once:true});
 const run=async()=>{
  if(signal.aborted)return cancel();if(location.origin!==publicOrigin||!window.RTCPeerConnection)return finish('WebRTC-test niet beschikbaar in deze browser.');
  const {room,key}=await peerTestKeys(code.trim());if(done)return;
  // No ICE server configuration: only direct host candidates, no media track.
  pc=new RTCPeerConnection({iceServers:[],iceTransportPolicy:'all'});
  const gather=async(desc:RTCSessionDescriptionInit)=>{await pc!.setLocalDescription(desc);if(pc!.iceGatheringState!=='complete')await new Promise<void>(resolve=>{let settled=false;const finish=()=>{if(settled)return;settled=true;clearTimeout(t);pc?.removeEventListener('icegatheringstatechange',update);resolve()};const update=()=>{if(pc?.iceGatheringState==='complete')finish()};const t=setTimeout(finish,8000);pc!.addEventListener('icegatheringstatechange',update);update()});return pc!.localDescription!.sdp};
  const send=async(sdp:string)=>{const box=await sealPeerTest(key,room,role,sdp);if(!done&&ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:'signal',box}))};
  const connectChannel=(channel:RTCDataChannel)=>{dc=channel;const challenge=nieuwPeerTestCode();let receivedChallenge='';channel.onopen=()=>{status('Direct kanaal geopend; ping testen…');if(role==='phone')channel.send('ping:'+challenge)};channel.onmessage=e=>{if(typeof e.data!=='string')return;if(role==='mac'&&/^ping:[A-Za-z0-9_-]{22}$/.test(e.data)){receivedChallenge=e.data.slice(5);channel.send('pong:'+receivedChallenge);status('Directe ping ontvangen; bevestiging afwachten…')}else if(role==='phone'&&e.data==='pong:'+challenge){channel.send('ack:'+challenge);status('GESLAAGD: rechtstreekse WebRTC-ping. Geen audio verzonden.');done=true;finishTimer=setTimeout(close,1200)}else if(role==='mac'&&receivedChallenge!==''&&e.data==='ack:'+receivedChallenge){finish('GESLAAGD: rechtstreekse WebRTC-ping. Geen audio verzonden.')}};};
  if(role==='mac')connectChannel(pc.createDataChannel('focus-ping',{ordered:true}));else pc.ondatachannel=e=>{if(e.channel.label==='focus-ping')connectChannel(e.channel);else e.channel.close()};
  ws=new WebSocket(publicOrigin.replace('https:','wss:')+'/api/sam-peer-test');status('Wachten op de andere testdeelnemer…');
  ws.onopen=()=>ws!.send(JSON.stringify({type:'join',room,role}));ws.onerror=()=>finish('Vercel-testverbinding kon niet worden geopend.');ws.onclose=()=>{if(!done)finish(paired?'Testverbinding gesloten vóór bevestigde ping.':'Geen gekoppelde testsessie. Controleer testcode en probeer opnieuw.')};
  ws.onmessage=e=>{void(async()=>{if(done||typeof e.data!=='string')return;const m=JSON.parse(e.data);if(m.type==='ready'&&!paired){paired=true;status('Testcode gekoppeld; directe verbinding zoeken…');if(role==='mac')await send(await gather(await pc!.createOffer()))}else if(m.type==='signal'&&paired){const remoteRole=role==='mac'?'phone':'mac';const sdp=await openPeerTest(key,room,remoteRole,m.box);await pc!.setRemoteDescription({type:role==='mac'?'answer':'offer',sdp});if(role==='phone')await send(await gather(await pc!.createAnswer()))}})().catch(()=>finish('Versleutelde WebRTC-test kon niet worden afgerond.'))};
 };
 void run().catch(()=>finish('Test kan niet starten. Controleer testcode.'));return cancel;
}
