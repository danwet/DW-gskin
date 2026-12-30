"use client";
import {useEffect,useSyncExternalStore} from 'react';
let owner='',muted=true;const listeners=new Set<()=>void>();
const key=(a:string)=>a.trim().toLowerCase();
const emit=()=>listeners.forEach(f=>f());
export const leesWebSamMute=(a:string)=>owner!==key(a)||muted;
export const abonneerWebSamMute=(f:()=>void)=>{listeners.add(f);return()=>{listeners.delete(f);};};
export function bindWebSamMute(a:string){if(owner===key(a))return;owner=key(a);muted=true;emit();}
export function zetWebSamMute(a:string,next:boolean){if(owner!==key(a))return;if(muted!==next){muted=next;emit();}}
export function useWebSamMute(a:string){useEffect(()=>bindWebSamMute(a),[a]);return useSyncExternalStore(abonneerWebSamMute,()=>leesWebSamMute(a),()=>true);}
