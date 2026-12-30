"use client";
import {useEffect,useRef,useState} from 'react';
import {bewaarWerkrit,leegWerkrit,leesWerkrit,valideerWerkrit,WERKDAGEN,type WerkritSchema} from '@/lib/werkrit-schema';
export function WerkritInstellingen({account}:{account:string}){
 const [schema,setSchema]=useState<WerkritSchema>(()=>leesWerkrit(account)??leegWerkrit()),[melding,setMelding]=useState(''),[bezig,setBezig]=useState(false);
 const verzoek=useRef<AbortController|null>(null);
 useEffect(()=>()=>verzoek.current?.abort(),[]);
 const toggle=(dag:number)=>setSchema(s=>({...s,dagen:s.dagen.includes(dag)?s.dagen.filter(d=>d!==dag):[...s.dagen,dag]}));
 const opslaan=()=>{try{bewaarWerkrit(account,schema);setMelding('Werkrit opgeslagen op deze Mac.');}catch{setMelding('Kies een volledig werkadres, werkdagen en aankomsttijd.');}};
 const wissen=()=>{verzoek.current?.abort();try{bewaarWerkrit(account,null);setSchema(leegWerkrit());setMelding('Automatische werkrit uitgeschakeld.');}catch{setMelding('De werkrit kon niet worden gewist.');}};
 const haalAdres=async()=>{verzoek.current?.abort();const c=new AbortController();verzoek.current=c;setBezig(true);setMelding('');try{const r=await fetch('/native/werkrit/adres',{cache:'no-store',signal:AbortSignal.any([c.signal,AbortSignal.timeout(3500)])});const d=r.ok?await r.json():null;if(c.signal.aborted)return;if(typeof d?.adres==='string'&&d.adres.trim()){setSchema(s=>({...s,adres:d.adres}));setMelding('Bevestigd werkadres ingevuld. Sla op om de werkrit te activeren.');}else setMelding('Geen eenduidig werkadres in Het Brein. Vul het adres zelf in.');}catch{if(!c.signal.aborted)setMelding('Het werkadres kon niet lokaal worden opgehaald.');}finally{if(verzoek.current===c){verzoek.current=null;setBezig(false);}}};
 const input='w-full rounded-xl border border-[var(--line)] bg-[var(--glass-bg)] px-3 py-2 text-[14px] focus-ring';
 return <div className="space-y-4 px-4 py-4">
  <p className="text-[13px] text-[var(--muted)]">Op je gekozen werkdagen controleert Filemon je rit als een virtuele afspraak. Er wordt niets in je agenda gezet. Meldingen over files volgen alleen als een bevestigde vertraging je vertrektijd beïnvloedt.</p>
  <label className="block text-[13px]">Werkadres<input className={input} value={schema.adres} maxLength={180} onChange={e=>{setSchema(s=>({...s,adres:e.target.value}));setMelding('');}} placeholder="Straat 1, postcode Plaats" autoComplete="off"/></label>
  <button type="button" className="focus-ring rounded-lg px-2 py-1 text-[13px] underline" disabled={bezig} onClick={()=>void haalAdres()}>Gebruik bestaand werkadres uit Het Brein</button>
  <fieldset className="space-y-2"><legend className="text-[13px]">Werkdagen</legend><div className="flex gap-3 flex-wrap">{WERKDAGEN.map(d=><label key={d.dag} className="flex items-center gap-1 text-[14px]"><input type="checkbox" checked={schema.dagen.includes(d.dag)} onChange={()=>toggle(d.dag)}/>{d.label}</label>)}</div></fieldset>
  <label className="block text-[13px]">Gewenste aankomsttijd (Nederlandse tijd)<input className={input} type="time" required value={schema.aankomst} onChange={e=>setSchema(s=>({...s,aankomst:e.target.value}))}/></label>
  <div className="flex gap-3"><button type="button" className="glass-float focus-ring rounded-lg px-4 py-2 text-[13px]" disabled={!valideerWerkrit(schema)} onClick={opslaan}>Opslaan</button><button type="button" className="focus-ring rounded-lg px-3 py-2 text-[13px]" onClick={wissen}>Werkrit uitschakelen</button></div>
  {melding&&<p role="status" className="text-[13px] text-[var(--muted)]">{melding}</p>}
 </div>;
}
