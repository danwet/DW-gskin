// Shared data contract only. Never import credentials into the browser.
import {fysiekAdres} from "./reis-bewaking";
export const WORK_BRIDGE_LAYERS=['scheepvaart','vliegtuigen','ov','verkeer','aardbevingen','natuurgebeurtenissen','radar','weer','luchtkwaliteit','iss','satellieten'] as const;
export type WorkBridgeLayer=typeof WORK_BRIDGE_LAYERS[number];
export type WorkBridgeCapability='status'|'hermes'|'hermes-audio'|'audio'|'kaart-laag'|'route'|'mac-locatie'|'voice-session'|'werkrit'|'phonic-live'|'webcams'|'newsy-archive'|'newsy-dossiers'|'newsy-dossier'|'newsy-topic-preference';
export type BridgeAudio={mime:'audio/wav';base64:string};
export type BridgeContext={vraag:string;antwoord:string}[];
export type BridgeWerkrit={adres:string;dagen:number[];aankomst:string};
export type BridgeWebcamBBox={northLat:number;eastLon:number;southLat:number;westLon:number;zoom:number};
export type WorkBridgeOp={capability:'newsy-archive';cursor:string|null}|{capability:'newsy-dossiers';cursor:string|null}|{capability:'newsy-dossier';id:string}|{capability:'newsy-topic-preference';id:string;hidden:boolean}|{capability:'webcam-status'}|({capability:'webcam-clusters'}&BridgeWebcamBBox)|{capability:'webcam-detail';id:string;vernieuw?:boolean}|{capability:'status'}|{capability:'mac-locatie'}|{capability:'route';start:{lat:number;lon:number}}|{capability:'kaart-laag';layer:WorkBridgeLayer}|{capability:'werkrit-lezen'}|{capability:'werkrit-opslaan';schema:BridgeWerkrit|null}|{capability:'voice-session';action:'start'|'end';sessie:string}|{capability:'hermes';vraag:string;recenteGesprek:BridgeContext;spraak?:boolean;sessie?:string}|{capability:'hermes-audio';audio:BridgeAudio;recenteGesprek:BridgeContext;spraak?:boolean;sessie?:string};
export type WorkBridgeKaartHint={laag:'verkeer'};
export type WorkBridgeStatus={online:boolean;capabilities:WorkBridgeCapability[];meldingenWachten?:boolean};
export const bridgeExact=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(',');
export const bridgeText=(v:unknown,max:number):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v);
export function leesWorkBridgeKaartHint(v:unknown):WorkBridgeKaartHint|null{return bridgeExact(v,['laag'])&&v.laag==='verkeer'?{laag:'verkeer'}:null;}
export const geldigeVoiceSessie=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const optionalSpeech=(o:unknown,keys:string[]):o is Record<string,unknown>=>!!o&&typeof o==='object'&&!Array.isArray(o)&&bridgeExact(o,[...keys,...(Object.hasOwn(o,'spraak')?['spraak']:[]),...(Object.hasOwn(o,'sessie')?['sessie']:[])])&&(!Object.hasOwn(o,'spraak')||typeof o.spraak==='boolean')&&(!Object.hasOwn(o,'sessie')||geldigeVoiceSessie(o.sessie));
const context=(v:unknown):v is BridgeContext=>Array.isArray(v)&&v.length<=3&&v.every(r=>bridgeExact(r,['vraag','antwoord'])&&bridgeText(r.vraag,350)&&bridgeText(r.antwoord,650));
export function leesBridgeWerkrit(v:unknown):BridgeWerkrit|null{
 if(!bridgeExact(v,['adres','dagen','aankomst'])||!bridgeText(v.adres,180)||!fysiekAdres(v.adres)||new TextEncoder().encode(v.adres.trim()).length>180||!Array.isArray(v.dagen)||v.dagen.length<1||v.dagen.length>5||!v.dagen.every(d=>Number.isInteger(d)&&d>=1&&d<=5)||new Set(v.dagen).size!==v.dagen.length||typeof v.aankomst!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(v.aankomst))return null;
 return {adres:v.adres.trim(),dagen:[...v.dagen].sort((a,b)=>a-b),aankomst:v.aankomst};
}
export const geldigeWebcamId=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,18}$/.test(v)&&!/^0+$/.test(v);
export function geldigNewsyCursor(v:unknown):v is string|null{return v===null||typeof v==='string'&&/^\d{1,12}:[a-f0-9]{64}$/.test(v);}
export function readWorkBridgeOp(o:unknown):WorkBridgeOp|null{
 if(bridgeExact(o,['capability','cursor'])&&(o.capability==='newsy-archive'||o.capability==='newsy-dossiers')&&geldigNewsyCursor(o.cursor))return {capability:o.capability,cursor:o.cursor};
 if(bridgeExact(o,['capability','id'])&&o.capability==='newsy-dossier'&&typeof o.id==='string'&&/^[a-f0-9]{64}$/.test(o.id))return {capability:'newsy-dossier',id:o.id};
 if(bridgeExact(o,['capability','id','hidden'])&&o.capability==='newsy-topic-preference'&&typeof o.id==='string'&&/^[a-f0-9]{64}$/.test(o.id)&&typeof o.hidden==='boolean')return {capability:'newsy-topic-preference',id:o.id,hidden:o.hidden};

 if(bridgeExact(o,['capability'])&&o.capability==='webcam-status')return {capability:'webcam-status'};
 if((bridgeExact(o,['capability','id'])||bridgeExact(o,['capability','id','vernieuw'])&&typeof o.vernieuw==='boolean')&&o.capability==='webcam-detail'&&geldigeWebcamId(o.id))return {capability:'webcam-detail',id:o.id,...(typeof o.vernieuw==='boolean'?{vernieuw:o.vernieuw}:{})};
 if(bridgeExact(o,['capability','northLat','eastLon','southLat','westLon','zoom'])&&o.capability==='webcam-clusters'){
  const {northLat,eastLon,southLat,westLon,zoom}=o;
  if(typeof northLat==='number'&&Number.isFinite(northLat)&&Math.abs(northLat)<=90&&typeof southLat==='number'&&Number.isFinite(southLat)&&Math.abs(southLat)<=90&&northLat>southLat&&typeof eastLon==='number'&&Number.isFinite(eastLon)&&Math.abs(eastLon)<=180&&typeof westLon==='number'&&Number.isFinite(westLon)&&Math.abs(westLon)<=180&&typeof zoom==='number'&&Number.isInteger(zoom)&&zoom>=4&&zoom<=18)return {capability:'webcam-clusters',northLat,eastLon,southLat,westLon,zoom};
 }

 if(bridgeExact(o,['capability'])&&(o.capability==='status'||o.capability==='mac-locatie'||o.capability==='werkrit-lezen'))return {capability:o.capability};
 if(bridgeExact(o,['capability','schema'])&&o.capability==='werkrit-opslaan'){const schema=o.schema===null?null:leesBridgeWerkrit(o.schema);if(o.schema===null||schema)return {capability:o.capability,schema};}
 if(bridgeExact(o,['capability','action','sessie'])&&o.capability==='voice-session'&&(o.action==='start'||o.action==='end')&&geldigeVoiceSessie(o.sessie))return {capability:o.capability,action:o.action,sessie:o.sessie};
 if(bridgeExact(o,['capability','start'])&&o.capability==='route'&&bridgeExact(o.start,['lat','lon'])){const {lat,lon}=o.start;if(typeof lat==='number'&&typeof lon==='number'&&Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=50.6&&lat<=53.7&&lon>=3.2&&lon<=7.3&&Math.abs(lat-Math.round(lat*1000)/1000)<1e-10&&Math.abs(lon-Math.round(lon*1000)/1000)<1e-10)return {capability:'route',start:{lat,lon}};}
 if(bridgeExact(o,['capability','layer'])&&o.capability==='kaart-laag'&&WORK_BRIDGE_LAYERS.includes(o.layer as WorkBridgeLayer))return {capability:o.capability,layer:o.layer as WorkBridgeLayer};
 if(optionalSpeech(o,['capability','vraag','recenteGesprek'])&&o.capability==='hermes'&&bridgeText(o.vraag,2400)&&context(o.recenteGesprek))return {capability:o.capability,vraag:o.vraag.trim(),recenteGesprek:o.recenteGesprek.map(r=>({vraag:r.vraag,antwoord:r.antwoord})),...(typeof o.spraak==='boolean'?{spraak:o.spraak}:{}),...(geldigeVoiceSessie(o.sessie)?{sessie:o.sessie}:{})};
 if(optionalSpeech(o,['capability','audio','recenteGesprek'])&&o.capability==='hermes-audio'&&bridgeExact(o.audio,['mime','base64'])&&o.audio.mime==='audio/wav'&&typeof o.audio.base64==='string'&&o.audio.base64.length<=640060&&/^[A-Za-z0-9+/]+={0,2}$/.test(o.audio.base64)&&context(o.recenteGesprek))return {capability:o.capability,audio:{mime:'audio/wav',base64:o.audio.base64},recenteGesprek:o.recenteGesprek.map(r=>({...r})),...(typeof o.spraak==='boolean'?{spraak:o.spraak}:{}),...(geldigeVoiceSessie(o.sessie)?{sessie:o.sessie}:{})};
 return null;
}
export function readWorkBridgeStatus(v:unknown):WorkBridgeStatus|null{
 if(!(bridgeExact(v,['online','capabilities'])||(bridgeExact(v,['online','capabilities','meldingenWachten'])&&typeof v.meldingenWachten==='boolean'))||typeof v.online!=='boolean'||!Array.isArray(v.capabilities)||v.capabilities.length>15||!v.capabilities.every(c=>['status','hermes','hermes-audio','audio','kaart-laag','route','mac-locatie','voice-session','werkrit','phonic-live','webcams','newsy-archive','newsy-dossiers','newsy-dossier','newsy-topic-preference'].includes(c)))return null;
 return {online:v.online,capabilities:v.online?[...new Set(v.capabilities as WorkBridgeCapability[])]:[],...(typeof v.meldingenWachten==='boolean'?{meldingenWachten:v.online&&v.meldingenWachten}:{})};
}
