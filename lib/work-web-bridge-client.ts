"use client";
import {useEffect,useState} from 'react';
import {readWorkBridgeStatus,type WorkBridgeOp,type WorkBridgeStatus} from './work-web-bridge-contract';
const offline:WorkBridgeStatus={online:false,capabilities:[]};
let owner:string|undefined, snapshot=offline, checking=false, checkedAt=0, pending:Promise<void>|null=null, version=0;
const listeners=new Set<()=>void>();const emit=()=>listeners.forEach(f=>f());
export type WorkBridgeFailure='offline'|'busy'|'unavailable'|'timeout'|'forbidden'|'invalid'|'network';
export class WorkBridgeRequestError extends Error{constructor(public readonly reden:WorkBridgeFailure){super('Mac-verbinding niet beschikbaar.');this.name='WorkBridgeRequestError';}}
export async function workBridgeRequest(op:WorkBridgeOp,signal?:AbortSignal):Promise<unknown>{
 const rev=version;let r:Response;try{r=await fetch('/api/work-bridge',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(op),signal});}catch(e){if(rev===version&&!signal?.aborted){snapshot=offline;checkedAt=Date.now();emit();}throw e;}
 const value=await r.json().catch(()=>null);
 if(!r.ok||!value||!Object.hasOwn(value,'resultaat')){
  if(rev===version&&([401,403].includes(r.status)||value?.code==='offline')){snapshot=offline;checkedAt=Date.now();emit();}
  throw new WorkBridgeRequestError(r.status===401||r.status===403?'forbidden':r.status===429?'busy':r.status===504||value?.code==='timeout'?'timeout':value?.code==='offline'?'offline':r.status===503?'unavailable':'invalid');
 }
 return value.resultaat;
}
function changeOwner(account:string){if(owner===account)return;owner=account;version++;snapshot=offline;checking=false;checkedAt=0;pending=null;emit();}
function refresh(account:string,force=false){
 changeOwner(account);if(pending)return pending;if(!force&&Date.now()-checkedAt<20000)return Promise.resolve();
 const rev=version;checking=true;emit();
 pending=workBridgeRequest({capability:'status'},AbortSignal.timeout(8000)).then(v=>{if(rev===version)snapshot=readWorkBridgeStatus(v)??offline;}).catch(()=>{if(rev===version)snapshot=offline;}).finally(()=>{if(rev!==version)return;checking=false;checkedAt=Date.now();pending=null;emit();});return pending;
}
export function useWorkBridgeStatus(account?:string){
 const [,redraw]=useState(0);
 useEffect(()=>{if(!account)return;const update=()=>redraw(v=>v+1);listeners.add(update);if(document.visibilityState==='visible')void refresh(account);const visible=()=>{if(document.visibilityState==='visible')void refresh(account);};document.addEventListener('visibilitychange',visible);return()=>{listeners.delete(update);document.removeEventListener('visibilitychange',visible);};},[account]);
 return {...(owner===account&&account?snapshot:offline),checking:owner===account&&checking,refresh:()=>account?refresh(account,true):Promise.resolve()};
}

// Subscribe to the existing status cache without starting a second refresh.
export function useWorkBridgeStatusSnapshot(account?:string){
 const [,redraw]=useState(0);useEffect(()=>{const update=()=>redraw(v=>v+1);listeners.add(update);return()=>{listeners.delete(update);};},[account]);
 return owner===account&&account?snapshot:offline;
}
