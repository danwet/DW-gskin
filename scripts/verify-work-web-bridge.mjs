import assert from 'node:assert/strict';
import {build} from 'esbuild';
const out=await build({entryPoints:['lib/work-web-bridge-server.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent',plugins:[{name:'server-only-fixture',setup(b){b.onResolve({filter:/^server-only$/},()=>({path:'test',namespace:'empty'}));b.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:'export {}',loader:'js'}));}}]});
const {handleWorkBridge,workBridgeConfig,sealWorkBridge,openWorkBridge,serverMemoGrant,memoBrowserOrigin}=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
const env={WORK_BRIDGE_ENABLED:'1',WORK_BRIDGE_ORIGIN:'https://focus.example.test',WORK_BRIDGE_OWNER:'fixture@example.test',WORK_BRIDGE_URL:'https://focus-relay.fixture.workers.dev/work-bridge/v1',WORK_BRIDGE_RELAY_TOKEN:'a'.repeat(43),WORK_BRIDGE_SECRET:'ab'.repeat(32)};
const config=workBridgeConfig(env);assert(config);assert.equal(workBridgeConfig({...env,WORK_BRIDGE_ENABLED:'0'}),null);assert.equal(workBridgeConfig({...env,WORK_BRIDGE_URL:'https://evil.example.test/work-bridge/v1'}),null);
let calls=0; const auth=async()=>({email:env.WORK_BRIDGE_OWNER,id:'fixture-id'});
const request=(o,origin=env.WORK_BRIDGE_ORIGIN)=>new Request(env.WORK_BRIDGE_ORIGIN+'/api/work-bridge',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(o)});
const send=async(url,opt)=>{calls++;assert.equal(url,env.WORK_BRIDGE_URL);assert.equal(opt.redirect,'error');assert.equal(opt.cache,'no-store');assert.equal(opt.headers.Authorization,'Bearer '+env.WORK_BRIDGE_RELAY_TOKEN);assert(!opt.body.includes('fixture@example.test'));const a=openWorkBridge(config.secret,'request',JSON.parse(opt.body));assert.equal(a.owner,env.WORK_BRIDGE_OWNER);assert(!Object.hasOwn(a,'url'));let resultaat;
 if(a.op.capability==='status')resultaat={online:true,capabilities:['status','hermes','hermes-audio','audio','route','kaart-laag','voice-session','werkrit'],meldingenWachten:true};
 else if(a.op.capability==='kaart-laag')resultaat={tijd:Date.now(),layer:a.op.layer,bytes:Buffer.from('fixture').toString('base64')};
 else if(a.op.capability==='route')resultaat={tijd:Date.now(),minuten:47,lijn:[[4.5,52.1],[5.1,52.2]]};
 else if(a.op.capability==='werkrit-lezen')resultaat={schema:null,ingesteld:false};
 else if(a.op.capability==='werkrit-opslaan')resultaat={schema:a.op.schema,ingesteld:true};
 else if(a.op.capability==='voice-session')resultaat={actief:a.op.action==='start'};
 else if(a.op.capability==='hermes-audio')resultaat={vraag:'Hallo',antwoord:'Goedemorgen'};
 else resultaat={antwoord:'Testantwoord'};
 return Response.json(sealWorkBridge(config.secret,'response',{id:a.id,resultaat}));};
assert.equal((await handleWorkBridge(request({capability:'status'}),null,auth,send)).status,503);
assert.equal((await handleWorkBridge(request({capability:'status'},'https://cross.example.test'),config,auth,send)).status,403);
assert.equal((await handleWorkBridge(request({capability:'status'}),config,async()=>({email:'other@example.test',id:'other'}),send)).status,401);
assert.equal((await handleWorkBridge(request({capability:'kaart-laag',layer:'arbitrary'}),config,auth,send)).status,400);
assert.equal((await handleWorkBridge(request({capability:'route'}),config,auth,send)).status,400);
assert.equal((await handleWorkBridge(request({capability:'route',start:{lat:52.123456,lon:4.5}}),config,auth,send)).status,400);
assert.equal(calls,0);
const run=async op=>{const r=await handleWorkBridge(request(op),config,auth,send);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store, private');return (await r.json()).resultaat;};
const status=await run({capability:'status'});assert(status.capabilities.includes('audio'));assert.equal(status.meldingenWachten,true);assert.equal((await run({capability:'kaart-laag',layer:'verkeer'})).bytes,'Zml4dHVyZQ==');assert.equal((await run({capability:'route',start:{lat:52.123,lon:4.5}})).minuten,47);assert.equal((await run({capability:'hermes',vraag:'testvraag',recenteGesprek:[]})).antwoord,'Testantwoord');
const wav=Buffer.alloc(46);wav.write('RIFF',0);wav.writeUInt32LE(38,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(2,40);
assert.equal((await run({capability:'hermes-audio',audio:{mime:'audio/wav',base64:wav.toString('base64')},recenteGesprek:[]})).vraag,'Hallo');wav.writeUInt32LE(48000,24);assert.equal((await handleWorkBridge(request({capability:'hermes-audio',audio:{mime:'audio/wav',base64:wav.toString('base64')},recenteGesprek:[]}),config,auth,send)).status,400);
const offline=await handleWorkBridge(request({capability:'status'}),config,auth,async()=>new Response(null,{status:503,headers:{'X-Work-Bridge-Relay':'offline'}}));assert.equal((await offline.json()).code,'offline');const source=await handleWorkBridge(request({capability:'kaart-laag',layer:'verkeer'}),config,auth,async()=>new Response(null,{status:503}));assert.equal((await source.json()).code,'capability_unavailable');
const corrupt=await handleWorkBridge(request({capability:'status'}),config,auth,async()=>Response.json(sealWorkBridge(config.secret,'response',{id:'wrong',resultaat:{online:true,capabilities:['status']}})));assert.equal(corrupt.status,502);
const werkrit={adres:'Fictieve straat 42, Testplaats',dagen:[1,3,5],aankomst:'08:15'};
assert.deepEqual(await run({capability:'werkrit-lezen'}),{schema:null,ingesteld:false});
assert.deepEqual(await run({capability:'werkrit-opslaan',schema:werkrit}),{schema:werkrit,ingesteld:true});
assert.deepEqual(await run({capability:'werkrit-opslaan',schema:null}),{schema:null,ingesteld:true});
for(const schema of [{...werkrit,adres:'https://example.invalid'},{...werkrit,dagen:[1,1]},{...werkrit,aankomst:'25:00'},{...werkrit,extra:1}])assert.equal((await handleWorkBridge(request({capability:'werkrit-opslaan',schema}),config,auth,send)).status,400);
const incorrectSave=await handleWorkBridge(request({capability:'werkrit-opslaan',schema:werkrit}),config,auth,async(_url,opt)=>{const a=openWorkBridge(config.secret,'request',JSON.parse(opt.body));return Response.json(sealWorkBridge(config.secret,'response',{id:a.id,resultaat:{schema:null,ingesteld:true}}));});assert.equal(incorrectSave.status,502);
const sessie='0123456789abcdef0123456789abcdef';
assert.deepEqual(await run({capability:'voice-session',action:'start',sessie}),{actief:true});
assert.deepEqual(await run({capability:'voice-session',action:'end',sessie}),{actief:false});
for(const op of [{capability:'voice-session',action:'start',sessie:'bad'},{capability:'voice-session',action:'start',sessie,url:'https://example.invalid'},{capability:'voice-session',action:'invalid',sessie}] )assert.equal((await handleWorkBridge(request(op),config,auth,send)).status,400);
console.log('Web-Mac gateway: disabled, owner/origin, strict route/audio/layer, encrypted envelope, no cache, validation, offline/source distinction OK. No real network.');

// Explicit muted query must not request speech; only a fixed public traffic
// hint can travel back to the initiating browser. No command/address/URL.
const muted={capability:'hermes',vraag:'Wat zijn de files?',recenteGesprek:[],spraak:false};
const synthWav=Buffer.alloc(46);synthWav.write('RIFF',0);synthWav.writeUInt32LE(38,4);synthWav.write('WAVEfmt ',8);synthWav.writeUInt32LE(16,16);synthWav.writeUInt16LE(1,20);synthWav.writeUInt16LE(1,22);synthWav.writeUInt32LE(16000,24);synthWav.writeUInt32LE(32000,28);synthWav.writeUInt16LE(2,32);synthWav.writeUInt16LE(16,34);synthWav.write('data',36);synthWav.writeUInt32LE(2,40);
const wavResult={mime:'audio/wav',base64:synthWav.toString('base64')};
const returning=resultaat=>async(_url,opt)=>{const a=openWorkBridge(config.secret,'request',JSON.parse(opt.body));assert.equal(a.op.spraak,false);return Response.json(sealWorkBridge(config.secret,'response',{id:a.id,resultaat}));};
assert.equal((await handleWorkBridge(request({...muted,spraak:'false'}),config,auth,send)).status,400);
const goodHint=await handleWorkBridge(request(muted),config,auth,returning({antwoord:'Fictieve files',kaart:{laag:'verkeer'}}));assert.equal(goodHint.status,200);assert.deepEqual((await goodHint.json()).resultaat.kaart,{laag:'verkeer'});
assert.equal((await handleWorkBridge(request(muted),config,auth,returning({antwoord:'Fictief',audio:wavResult}))).status,502,'muted response must not contain audio');
for(const kaart of [{laag:'privé'},{laag:'verkeer',url:'https://example.invalid'},{actie:'open',laag:'verkeer'}])assert.equal((await handleWorkBridge(request(muted),config,auth,returning({antwoord:'Test',kaart}))).status,502);
const timed=await handleWorkBridge(request(muted),config,auth,async()=>new Response(null,{status:504,headers:{'X-Work-Bridge-Relay':'timeout'}}));assert.equal((await timed.json()).code,'timeout');

// End-to-end synthetic encrypted request through the REAL relay core and a
// fictitious loopback broker that returns a bounded WAV; no open socket to
// production, no playback and no user credentials.
const {RelayCore}=await import('../experiments/work-bridge-relay/relay-core.mjs');
const relayEnv={WORK_BRIDGE_RELAY_TOKEN:env.WORK_BRIDGE_RELAY_TOKEN,WORK_BRIDGE_MAC_TOKEN:'b'.repeat(43)};
let relay,received=0;
const socket={readyState:1,send(text){const frame=JSON.parse(text);assert.equal(frame.type,'request');assert(!text.includes('fictieve gesproken test'));const clear=openWorkBridge(config.secret,'request',frame.envelope);received++;assert.equal(clear.op.capability,'hermes-audio');assert.equal(clear.op.spraak,true);assert.equal(clear.op.sessie,sessie);assert.equal(clear.op.audio.base64,synthWav.toString('base64'));queueMicrotask(()=>relay.webSocketMessage(socket,JSON.stringify({type:'response',id:frame.id,status:200,envelope:sealWorkBridge(config.secret,'response',{id:clear.id,resultaat:{vraag:'Fictieve gesproken test',antwoord:'Fictief antwoord',audio:wavResult,kaart:{laag:'verkeer'}}})})));}};
relay=new RelayCore({getWebSockets:()=>[socket]},relayEnv,{enableHeartbeat:false,timeout:1000});
const voice={capability:'hermes-audio',audio:{mime:'audio/wav',base64:synthWav.toString('base64')},recenteGesprek:[],spraak:true,sessie};
const e2e=await handleWorkBridge(request(voice),config,auth,(url,opt)=>relay.fetch(new Request(url,opt)));
assert.equal(e2e.status,200);const result=(await e2e.json()).resultaat;assert.equal(result.vraag,'Fictieve gesproken test');assert.deepEqual(result.audio,wavResult);assert.deepEqual(result.kaart,{laag:'verkeer'});assert.equal(received,1);
console.log('Synthetic encrypted voice roundtrip through real relay core, typed mute suppresses WAV, strict browser-only traffic hint, timeout distinct; no production traffic or playback.');

// Private memo grant exchange is inaccessible to the general browser bridge;
// only the dedicated, owner-authenticated same-origin server path can call it.
const memoReq=(method='GET',origin=env.WORK_BRIDGE_ORIGIN,site='same-origin')=>new Request(env.WORK_BRIDGE_ORIGIN+'/api/focus-notities?list=1',{method,headers:{...(origin?{origin}:{}),'sec-fetch-site':site}});
let memoCalls=0;const sealedGrant='v1.'+'a'.repeat(16)+'.'+'b'.repeat(22)+'.synthetic_only';const memoSend=(result,wrongId=false)=>async(url,opt)=>{memoCalls++;assert.equal(url,env.WORK_BRIDGE_URL);const v=openWorkBridge(config.secret,'request',JSON.parse(opt.body));assert.deepEqual(v.op,{capability:'memo-grant'});assert.equal(v.owner,env.WORK_BRIDGE_OWNER);assert(!opt.body.includes(sealedGrant));return Response.json(sealWorkBridge(config.secret,'response',{id:wrongId?'wrong-id':v.id,resultaat:result}));};
assert.equal((await handleWorkBridge(request({capability:'memo-grant'}),config,auth,()=>{throw Error('must never reach broker')})).status,400);
assert.equal((await handleWorkBridge(request({capability:'memo-grant'}),config,async()=>null,send)).status,401);
assert(!memoBrowserOrigin(memoReq('GET','https://foreign.example.test'),config,env.WORK_BRIDGE_OWNER));assert(!memoBrowserOrigin(memoReq('POST'),config,env.WORK_BRIDGE_OWNER));assert(!memoBrowserOrigin(memoReq('GET',null,'cross-site'),config,env.WORK_BRIDGE_OWNER));assert(!memoBrowserOrigin(memoReq('PATCH',null),config,env.WORK_BRIDGE_OWNER));
assert.deepEqual(await serverMemoGrant(memoReq(),config,'other@example.test',memoSend({connected:true,grant:sealedGrant})),{ok:false,code:'forbidden'});assert.equal(memoCalls,0);
assert.deepEqual(await serverMemoGrant(memoReq('GET',null),config,env.WORK_BRIDGE_OWNER,memoSend({connected:true,grant:sealedGrant})),{ok:true,grant:sealedGrant});
assert.deepEqual(await serverMemoGrant(memoReq('PATCH'),config,env.WORK_BRIDGE_OWNER,memoSend({connected:false})),{ok:false,code:'not-connected'});
assert.deepEqual(await serverMemoGrant(memoReq(),config,env.WORK_BRIDGE_OWNER,memoSend({connected:true,grant:sealedGrant,extra:'no'})),{ok:false,code:'mac-offline'});
assert.deepEqual(await serverMemoGrant(memoReq(),config,env.WORK_BRIDGE_OWNER,memoSend({connected:true,grant:sealedGrant},true)),{ok:false,code:'mac-offline'});
assert.deepEqual(await serverMemoGrant(memoReq(),config,env.WORK_BRIDGE_OWNER,async()=>new Response(null,{status:403})),{ok:false,code:'mac-offline'});
console.log('Memo grant: browser generic op denied, owner/origin/GET/PATCH only, encrypted server-only response strict, locked/offline and missing grant fail closed. No actual token or network.');

// Windy owner capability: only bbox and catalog ID, never a key/URL parameter.
const webcamBbox={capability:'webcam-clusters',northLat:53,eastLon:6,southLat:51,westLon:3,zoom:8};
const webcamResult={id:'123',label:'Public fixture',previewUrl:'https://images-webcams.windy.com/00/123/current/preview/123.jpg?token=fixture',detailUrl:'https://www.windy.com/webcams/123',width:320,height:180,lastUpdatedOn:'2026-01-01T10:00:00Z',expiresAt:Date.now()+400000};
const webcamReturn=resultaat=>async(_url,opt)=>{const a=openWorkBridge(config.secret,'request',JSON.parse(opt.body));assert(a.owner===env.WORK_BRIDGE_OWNER);assert(!('key' in a.op));return Response.json(sealWorkBridge(config.secret,'response',{id:a.id,resultaat}));};
for(const op of [{capability:'webcam-status',key:'fixture'},{capability:'webcam-detail',id:'https://evil.invalid'},{...webcamBbox,url:'https://evil.invalid'},{...webcamBbox,zoom:3},{...webcamBbox,northLat:100}])assert.equal((await handleWorkBridge(request(op),config,auth,send)).status,400);
assert.equal((await handleWorkBridge(request({capability:'webcam-status'}),config,auth,webcamReturn({configured:true}))).status,200);
assert.equal((await handleWorkBridge(request(webcamBbox),config,auth,webcamReturn({punten:[{id:'123',lat:52,lon:4,label:'Public fixture',clusterSize:1}],tijd:Date.now()}))).status,200);
assert.equal((await handleWorkBridge(request(webcamBbox),config,auth,webcamReturn({punten:[{id:'123',lat:10,lon:4,label:'Outside',clusterSize:1}],tijd:Date.now()}))).status,502);
assert.equal((await handleWorkBridge(request({capability:'webcam-detail',id:'123'}),config,auth,webcamReturn(webcamResult))).status,200);
const webcamTimelapse={...webcamResult,previewUrl:null,width:null,height:null,liveUrl:null,dayUrl:'https://webcams.windy.com/webcams/public//player?webcamId=123&playerType=day'};
assert.equal((await handleWorkBridge(request({capability:'webcam-detail',id:'123'}),config,auth,webcamReturn(webcamTimelapse))).status,200);
for(const corrupt of [{...webcamTimelapse,dayUrl:webcamTimelapse.dayUrl.replace('123','456')},{...webcamTimelapse,dayUrl:webcamTimelapse.dayUrl+'&extra=bad'},{...webcamTimelapse,dayUrl:webcamTimelapse.dayUrl.replace('playerType=day','playerType=live')}])assert.equal((await handleWorkBridge(request({capability:'webcam-detail',id:'123'}),config,auth,webcamReturn(corrupt))).status,502);

for(const corrupt of [{...webcamResult,previewUrl:'https://images-webcams.windy.com.evil.invalid/123/preview/123.jpg'},{...webcamResult,detailUrl:'https://www.windy.com/webcams/456'},{...webcamResult,expiresAt:Date.now()-1},{...webcamResult,key:'do not expose'}])assert.equal((await handleWorkBridge(request({capability:'webcam-detail',id:'123'}),config,auth,webcamReturn(corrupt))).status,502);
console.log('Windy strict owner relay public bbox/detail URL and expiry fixtures pass (no network).');

// The provider also publishes a path-based iframe and may omit preview sizes.
const officialPlayer={...webcamResult,previewUrl:null,width:null,height:null,liveUrl:'https://webcams.windy.com/webcams/public/embed/player/123/live',dayUrl:null};
assert.equal((await handleWorkBridge(request({capability:'webcam-detail',id:'123',vernieuw:true}),config,auth,webcamReturn(officialPlayer))).status,200);
assert.equal((await handleWorkBridge(request({capability:'webcam-detail',id:'123',vernieuw:'true'}),config,auth,webcamReturn(officialPlayer))).status,400);
assert.equal((await handleWorkBridge(request({capability:'webcam-detail',id:'123'}),config,auth,webcamReturn({...webcamResult,width:null,height:null,previewUrl:'https://images-webcams.windy.com/current/preview/123.jpg?token=fixture'}))).status,200);
for(const liveUrl of ['https://webcams.windy.com/webcams/public/embed/player/456/live','https://webcams.windy.com/webcams/public/embed/player/123/day','https://webcams.windy.com/webcams/public/embed/player/123/live?extra=1'])assert.equal((await handleWorkBridge(request({capability:'webcam-detail',id:'123'}),config,auth,webcamReturn({...officialPlayer,liveUrl}))).status,502);
console.log('Windy verified modern iframe, intrinsic preview and explicit refresh fixture passes.');

// Native Newsy archive is a public cached, owner-bound read only.
const newsyOp={capability:'newsy-archive',cursor:null};
const newsyRow={id:'a'.repeat(64),titel:'Fictief nieuwsbericht',bron:'NOS',url:'https://nos.nl/artikel/123-fixture',samenvatting:'Fictieve RSS-beschrijving',stamp:Math.floor(Date.now()/1000),foto:'https://images.cdn.nos.nl/fixture.webp'};
const newsyReply=items=>async(_url,opt)=>{const a=openWorkBridge(config.secret,'request',JSON.parse(opt.body));assert.deepEqual(a.op,newsyOp);return Response.json(sealWorkBridge(config.secret,'response',{id:a.id,resultaat:{items,nextCursor:null}}));};
const newsy=await handleWorkBridge(request(newsyOp),config,auth,newsyReply([newsyRow]));assert.equal(newsy.status,200);assert.deepEqual((await newsy.json()).resultaat.items,[newsyRow]);
assert.equal((await handleWorkBridge(request({capability:'newsy-archive'}),config,auth,send)).status,400);
assert.equal((await handleWorkBridge(request({...newsyOp,account:'other@example.test'}),config,auth,send)).status,400);
for(const row of [{...newsyRow,foto:'https://evil.example.invalid/fixture.webp'},{...newsyRow,url:'https://evil.example.invalid/123'},{...newsyRow,stamp:1},{...newsyRow,secret:'not-public'}])assert.equal((await handleWorkBridge(request(newsyOp),config,auth,newsyReply([row]))).status,502);
assert.equal((await handleWorkBridge(request(newsyOp),config,auth,newsyReply([newsyRow,newsyRow]))).status,502);
const nuRow={...newsyRow,id:'b'.repeat(64),bron:'NU.nl',url:'https://www.nu.nl/fixture/123',foto:'https://images.nu.nl/fixture.jpg',soort:'bericht'};const opinionRow={...newsyRow,id:'c'.repeat(64),bron:'De Andere Krant',url:'https://deanderekrant.nl/fixture',foto:null,soort:'opinie'};assert.equal((await handleWorkBridge(request(newsyOp),config,auth,newsyReply([newsyRow,nuRow,opinionRow]))).status,200);assert.equal((await handleWorkBridge(request(newsyOp),config,auth,newsyReply([{...opinionRow,foto:nuRow.foto}]))).status,502);assert.equal((await handleWorkBridge(request(newsyOp),config,auth,newsyReply([{...nuRow,url:newsyRow.url}]))).status,502);
const licensed={...newsyRow,id:'d'.repeat(64),bron:'CBS',url:'https://www.cbs.nl/nl-nl/nieuws/2026/01/fixture',foto:null,soort:'bericht',lezing:{status:'volledig',summary:'Fictieve eigen korte samenvatting van een gelicentieerd artikel.',author:'CBS',license:'CC BY 4.0',license_url:'https://creativecommons.org/licenses/by/4.0/',policy_url:'https://www.cbs.nl/nl-nl/over-ons/website/copyright',read_at:newsyRow.stamp,word_count:234,media_omitted:true,related:[],audit:{policy:'gelicentieerd',attempts:[{attempt:1,tijd:newsyRow.stamp,fetch_status:'volledig',fetch_reason:'volledige_artikeltekst',read_at:newsyRow.stamp,word_count:234,analysis_reason:'bronbewijs_bevestigd',evidence_count:2,quality_status:'goedgekeurd',quality_reason:'hoofdpunten_gedekt',quality_evidence_count:2,manager_verified_at:newsyRow.stamp}],alternatives:[]}}};
assert.equal((await handleWorkBridge(request(newsyOp),config,auth,newsyReply([licensed]))).status,200);
for(const row of [{...licensed,lezing:{...licensed.lezing,paragraphs:['not allowed']}},{...licensed,lezing:{...licensed.lezing,license_url:'https://evil.invalid/license'}},{...newsyRow,soort:'bericht',lezing:licensed.lezing}])assert.equal((await handleWorkBridge(request(newsyOp),config,auth,newsyReply([row]))).status,502);
const dossierId='e'.repeat(64),dossierOp={capability:'newsy-dossiers',cursor:null},detailOp={capability:'newsy-dossier',id:dossierId};
const head={id:dossierId,title:'Fictief dossier',updatedAt:newsyRow.stamp,revision:1,sourceCount:2,status:'actueel',kind:'bericht',lead:'Fictieve eigen redactionele tekst.',media:null};
const dossierSource={id:licensed.id,publisher:'CBS',title:'Fictieve bron',url:licensed.url,publishedAt:newsyRow.stamp,readAt:newsyRow.stamp,author:'CBS',license:'CC BY 4.0',licenseUrl:licensed.lezing.license_url};
const companionSource={...dossierSource,id:'f'.repeat(64),publisher:'Global Voices',title:'Fictieve tweede bron',url:'https://globalvoices.org/2026/01/01/fixture',author:'Fixture',license:'CC BY 3.0',licenseUrl:'https://creativecommons.org/licenses/by/3.0/'};
const dossier={...head,firstPublishedAt:newsyRow.stamp,change:'Eerste versie',paragraphs:[{text:head.lead,sourceIds:[dossierSource.id,companionSource.id],kind:'bronclaim'}],sources:[dossierSource,companionSource]};
const dossierReply=(op,resultaat)=>async(_url,opt)=>{const a=openWorkBridge(config.secret,'request',JSON.parse(opt.body));assert.deepEqual(a.op,op);return Response.json(sealWorkBridge(config.secret,'response',{id:a.id,resultaat}));};
assert.equal((await handleWorkBridge(request(dossierOp),config,auth,dossierReply(dossierOp,{items:[head],nextCursor:null}))).status,200);
assert.equal((await handleWorkBridge(request(detailOp),config,auth,dossierReply(detailOp,dossier))).status,200);
assert.equal((await handleWorkBridge(request({...detailOp,account:'other@example.invalid'}),config,auth,send)).status,400);
assert.equal((await handleWorkBridge(request({capability:'newsy-dossiers'}),config,auth,send)).status,400);
for(const packet of [{...dossier,id:'f'.repeat(64)},{...dossier,sources:[{...dossierSource,url:'https://example.invalid/fixture'}]},{...dossier,paragraphs:[{...dossier.paragraphs[0],sourceIds:['f'.repeat(64)]}]}])assert.equal((await handleWorkBridge(request(detailOp),config,auth,dossierReply(detailOp,packet))).status,502);
const hideOp={capability:'newsy-topic-preference',id:dossierId,hidden:true};
const undoOp={...hideOp,hidden:false};
for(const op of [hideOp,undoOp]){const r=await handleWorkBridge(request(op),config,auth,dossierReply(op,{id:op.id,hidden:op.hidden}));assert.equal(r.status,200);assert.deepEqual((await r.json()).resultaat,{id:op.id,hidden:op.hidden});}
for(const op of [{...hideOp,account:'other@example.invalid'},{...hideOp,id:'Cuba'},{...hideOp,hidden:'true'},{capability:'newsy-topic-preference',id:dossierId}])assert.equal((await handleWorkBridge(request(op),config,auth,send)).status,400);
for(const receipt of [{id:hideOp.id,hidden:false},{id:'f'.repeat(64),hidden:true},{id:hideOp.id,hidden:true,subject:'Cuba'}])assert.equal((await handleWorkBridge(request(hideOp),config,auth,dossierReply(hideOp,receipt))).status,502);
console.log('Newsy authenticated encrypted archive read: strict cursor, source/photo URLs, retention, dedup and no arbitrary metadata.');

assert.deepEqual(await serverMemoGrant(memoReq('DELETE'),config,env.WORK_BRIDGE_OWNER,memoSend({connected:true,grant:sealedGrant})),{ok:true,grant:sealedGrant});
assert.equal(memoBrowserOrigin(memoReq('DELETE',null),config,env.WORK_BRIDGE_OWNER),false);
