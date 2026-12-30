"use client";
import {bewaarWerkritMirror,leesWerkrit,valideerWerkrit,werkritWachtOpMac,type WerkritSchema} from './werkrit-schema';
import {workBridgeRequest} from './work-web-bridge-client';
export const WERKRIT_CANONICAL_EVENT='gskin:werkrit-canonical';
export type WerkritStand={schema:WerkritSchema|null;ingesteld:boolean};
export function leesWerkritStand(raw:unknown):WerkritStand|null{
 if(!raw||typeof raw!=='object'||Object.keys(raw).sort().join(',')!=='ingesteld,schema')return null;
 const r=raw as Record<string,unknown>;if(typeof r.ingesteld!=='boolean')return null;
 if(r.schema===null)return{schema:null,ingesteld:r.ingesteld};const schema=valideerWerkrit(r.schema);return r.ingesteld&&schema?{schema,ingesteld:true}:null;
}
export function zelfdeWerkrit(a:WerkritSchema|null,b:WerkritSchema|null){return JSON.stringify(a)===JSON.stringify(b);}
export async function leesCanoniekWerkrit(account:string,native:boolean,signal:AbortSignal):Promise<WerkritStand>{
 if(!account||signal.aborted)throw Error('Werkrit niet beschikbaar.');let raw:unknown;
 if(native){const r=await fetch('/native/werkrit-schema?'+new URLSearchParams({account}),{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(3500)])});if(!r.ok)throw Error('Werkrit niet beschikbaar.');raw=await r.json();}
 else raw=await workBridgeRequest({capability:'werkrit-lezen'},AbortSignal.any([signal,AbortSignal.timeout(15000)]));
 signal.throwIfAborted();const stand=leesWerkritStand(raw);if(!stand)throw Error('Werkrit niet beschikbaar.');return stand;
}
export async function bewaarCanoniekWerkrit(account:string,native:boolean,schema:WerkritSchema|null,signal:AbortSignal):Promise<WerkritStand>{
 if(!account||signal.aborted||schema&&!valideerWerkrit(schema))throw Error('Werkrit ongeldig.');let raw:unknown;
 if(native){const r=await fetch('/native/werkrit-schema',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({account,schema}),signal:AbortSignal.any([signal,AbortSignal.timeout(3500)])});if(!r.ok)throw Error('Werkrit niet opgeslagen.');raw=await r.json();}
 else raw=await workBridgeRequest({capability:'werkrit-opslaan',schema},AbortSignal.any([signal,AbortSignal.timeout(15000)]));
 signal.throwIfAborted();const stand=leesWerkritStand(raw);if(!stand?.ingesteld||!zelfdeWerkrit(stand.schema,schema))throw Error('Mac heeft de werkrit niet bevestigd.');return stand;
}
/** An authoritative Mac value replaces the active Mac mirror. Browser drafts
 * that are explicitly pending are preserved until the owner chooses Save or
 * uses the Mac version. Never upload as a side effect of reading. */
export function pasCanoniekWerkritToe(account:string,stand:WerkritStand,native:boolean,force=false):boolean{
 if(!stand.ingesteld)return false;
 if(!native&&!force&&werkritWachtOpMac(account)&&!zelfdeWerkrit(leesWerkrit(account),stand.schema))return false;
 if(!zelfdeWerkrit(leesWerkrit(account),stand.schema)||werkritWachtOpMac(account))bewaarWerkritMirror(account,stand.schema,true);
 return true;
}
