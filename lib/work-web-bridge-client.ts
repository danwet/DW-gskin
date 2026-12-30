"use client";
import {useEffect,useState} from 'react';
import {readWorkBridgeStatus,type WorkBridgeOp,type WorkBridgeStatus,type WorkBridgeCapability} from './work-web-bridge-contract';
const offline:WorkBridgeStatus={online:false,capabilities:[]};
let owner:string|undefined, snapshot=offline, checking=false, checkedAt=0, pending:Promise<void>|null=null, version=0, proofAt=0;
const listeners=new Set<()=>void>();const emit=()=>listeners.forEach(f=>f());
export type WorkBridgeFailure='offline'|'busy'|'unavailable'|'timeout'|'forbidden'|'invalid'|'network';
export class WorkBridgeRequestError extends Error{constructor(public readonly reden:WorkBridgeFailure){super(({offline:'Mac-verbinding niet beschikbaar.',busy:'Mac verwerkt nog een andere aanvraag.',unavailable:'Deze lokale bron is niet beschikbaar.',timeout:'Mac-aanvraag duurde te lang.',forbidden:'Focus-sessie niet beschikbaar.',invalid:'Ongeldig antwoord van de Mac.',network:'Netwerkverzoek niet gelukt.'})[reden]);this.name='WorkBridgeRequestError';}}
export async function workBridgeRequest(op:WorkBridgeOp,signal?:AbortSignal,opt:{keepalive?:boolean;quiet?:boolean}={}):Promise<unknown>{
 const rev=version,begun=Date.now();let r:Response;try{r=await fetch('/api/work-bridge',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(op),signal,keepalive:opt.keepalive===true});}catch(e){if(signal?.aborted)throw e;if(!opt.quiet&&rev===version&&op.capability==='status'&&proofAt<=begun){snapshot=offline;checkedAt=Date.now();emit();}throw new WorkBridgeRequestError('network');}
 const value=await r.json().catch(()=>null);
 if(!r.ok||!value||!Object.hasOwn(value,'resultaat')){
  if(!opt.quiet&&rev===version&&([401,403].includes(r.status)||value?.code==='offline'&&proofAt<=begun)){snapshot=offline;checkedAt=Date.now();emit();}
  throw new WorkBridgeRequestError(r.status===401||r.status===403?'forbidden':r.status===429?'busy':r.status===504||value?.code==='timeout'?'timeout':value?.code==='offline'?'offline':r.status===503?'unavailable':'invalid');
 }
 const webcam=op.capability==='webcam-status'||op.capability==='webcam-clusters'||op.capability==='webcam-detail';
 if(!opt.quiet&&rev===version&&owner&&op.capability!=='status'&&op.capability!=='voice-session'&&(!webcam||!value.resultaat?.error&&!(op.capability==='webcam-status'&&value.resultaat?.configured!==true))){
  proofAt=Date.now();const cap:WorkBridgeCapability=op.capability==='werkrit-lezen'||op.capability==='werkrit-opslaan'?'werkrit':op.capability==='webcam-status'||op.capability==='webcam-clusters'||op.capability==='webcam-detail'?'webcams':op.capability;
  if(!snapshot.online||!snapshot.capabilities.includes(cap)){
   snapshot={online:true,capabilities:[...new Set<WorkBridgeCapability>([...snapshot.capabilities,cap])]};emit();
   // A real successful source request confirms the connection. Only one
   // coalesced capability refresh is needed after stale/offline status.
   void refresh(owner,true);
  }
 }
 return value.resultaat;
}
function changeOwner(account:string){if(owner===account)return;owner=account;version++;snapshot=offline;checking=false;checkedAt=0;proofAt=0;pending=null;emit();}
function refresh(account:string,force=false){
 changeOwner(account);if(pending)return pending;if(!force&&Date.now()-checkedAt<20000)return Promise.resolve();
 const rev=version,started=Date.now();checking=true;emit();
 pending=workBridgeRequest({capability:'status'},AbortSignal.timeout(8000)).then(v=>{if(rev===version){const next=readWorkBridgeStatus(v)??offline;if(next.online||proofAt<=started)snapshot=next;}}).catch(()=>{if(rev===version&&proofAt<=started)snapshot=offline;}).finally(()=>{if(rev!==version)return;checking=false;checkedAt=Date.now();pending=null;emit();});return pending;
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
