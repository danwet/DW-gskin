// Shared data contract only. Never import credentials into the browser.
export const WORK_BRIDGE_LAYERS=['scheepvaart','vliegtuigen','ov','verkeer','aardbevingen','natuurgebeurtenissen','radar','weer','luchtkwaliteit','iss','satellieten'] as const;
export type WorkBridgeLayer=typeof WORK_BRIDGE_LAYERS[number];
export type WorkBridgeCapability='status'|'hermes'|'hermes-audio'|'audio'|'kaart-laag'|'route'|'mac-locatie';
export type BridgeAudio={mime:'audio/wav';base64:string};
export type BridgeContext={vraag:string;antwoord:string}[];
export type WorkBridgeOp={capability:'status'}|{capability:'mac-locatie'}|{capability:'route';start:{lat:number;lon:number}}|{capability:'kaart-laag';layer:WorkBridgeLayer}|{capability:'hermes';vraag:string;recenteGesprek:BridgeContext;spraak?:boolean}|{capability:'hermes-audio';audio:BridgeAudio;recenteGesprek:BridgeContext;spraak?:boolean};
export type WorkBridgeKaartHint={laag:'verkeer'};
export type WorkBridgeStatus={online:boolean;capabilities:WorkBridgeCapability[];meldingenWachten?:boolean};
export const bridgeExact=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(',');
export const bridgeText=(v:unknown,max:number):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v);
export function leesWorkBridgeKaartHint(v:unknown):WorkBridgeKaartHint|null{return bridgeExact(v,['laag'])&&v.laag==='verkeer'?{laag:'verkeer'}:null;}
const optionalSpeech=(o:unknown,keys:string[]):o is Record<string,unknown>=>bridgeExact(o,keys)||(bridgeExact(o,[...keys,'spraak'])&&typeof o.spraak==='boolean');
const context=(v:unknown):v is BridgeContext=>Array.isArray(v)&&v.length<=3&&v.every(r=>bridgeExact(r,['vraag','antwoord'])&&bridgeText(r.vraag,350)&&bridgeText(r.antwoord,650));
export function readWorkBridgeOp(o:unknown):WorkBridgeOp|null{
 if(bridgeExact(o,['capability'])&&(o.capability==='status'||o.capability==='mac-locatie'))return {capability:o.capability};
 if(bridgeExact(o,['capability','start'])&&o.capability==='route'&&bridgeExact(o.start,['lat','lon'])){const {lat,lon}=o.start;if(typeof lat==='number'&&typeof lon==='number'&&Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=50.6&&lat<=53.7&&lon>=3.2&&lon<=7.3&&Math.abs(lat-Math.round(lat*1000)/1000)<1e-10&&Math.abs(lon-Math.round(lon*1000)/1000)<1e-10)return {capability:'route',start:{lat,lon}};}
 if(bridgeExact(o,['capability','layer'])&&o.capability==='kaart-laag'&&WORK_BRIDGE_LAYERS.includes(o.layer as WorkBridgeLayer))return {capability:o.capability,layer:o.layer as WorkBridgeLayer};
 if(optionalSpeech(o,['capability','vraag','recenteGesprek'])&&o.capability==='hermes'&&bridgeText(o.vraag,2400)&&context(o.recenteGesprek))return {capability:o.capability,vraag:o.vraag.trim(),recenteGesprek:o.recenteGesprek.map(r=>({vraag:r.vraag,antwoord:r.antwoord})),...(typeof o.spraak==='boolean'?{spraak:o.spraak}:{})};
 if(optionalSpeech(o,['capability','audio','recenteGesprek'])&&o.capability==='hermes-audio'&&bridgeExact(o.audio,['mime','base64'])&&o.audio.mime==='audio/wav'&&typeof o.audio.base64==='string'&&o.audio.base64.length<=640060&&/^[A-Za-z0-9+/]+={0,2}$/.test(o.audio.base64)&&context(o.recenteGesprek))return {capability:o.capability,audio:{mime:'audio/wav',base64:o.audio.base64},recenteGesprek:o.recenteGesprek.map(r=>({...r})),...(typeof o.spraak==='boolean'?{spraak:o.spraak}:{})};
 return null;
}
export function readWorkBridgeStatus(v:unknown):WorkBridgeStatus|null{
 if(!(bridgeExact(v,['online','capabilities'])||(bridgeExact(v,['online','capabilities','meldingenWachten'])&&typeof v.meldingenWachten==='boolean'))||typeof v.online!=='boolean'||!Array.isArray(v.capabilities)||v.capabilities.length>8||!v.capabilities.every(c=>['status','hermes','hermes-audio','audio','kaart-laag','route','mac-locatie'].includes(c)))return null;
 return {online:v.online,capabilities:v.online?[...new Set(v.capabilities as WorkBridgeCapability[])]:[],...(typeof v.meldingenWachten==='boolean'?{meldingenWachten:v.online&&v.meldingenWachten}:{})};
}
