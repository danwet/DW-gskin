"use client";
import {useCallback,useState} from 'react';
import {X} from 'lucide-react';

/** A dismissal is UI-only and survives map-mode toggles. A genuine new message
 * arrives through zet(), even when the new request returns the same error text.
 * Functional no-op updates must not resurrect a dismissed message. */
export function useKaartMelding(){
 const [melding,zetMelding]=useState({tekst:'',gesloten:false});
 const zet=useCallback((nieuw:string|((vorig:string)=>string))=>{
  zetMelding(vorig=>{
   const tekst=typeof nieuw==='function'?nieuw(vorig.tekst):nieuw;
   if(typeof nieuw==='function'&&tekst===vorig.tekst)return vorig;
   return {tekst,gesloten:false};
  });
 },[]);
 const sluit=()=>zetMelding(vorig=>vorig===melding?{...vorig,gesloten:true}:vorig);
 return {melding,zet,sluit};
}

export function FocusKaartMelding({tekst,onClose}:{tekst:string;onClose:()=>void}){
 return <div className="focus-kaart-punt glass-float focus-kaart-melding"><span className="focus-kaart-melding-tekst" role="status">{tekst}</span><button type="button" className="focus-ring focus-kaart-melding-sluit" title="Sluiten" aria-label="Sluit kaartmelding" onClick={onClose}><X size={14} strokeWidth={1.8} aria-hidden="true"/></button></div>;
}
