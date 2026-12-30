"use client";
import {useEffect,useRef,useState} from 'react';
import {bewaarWerkritMirror,leegWerkrit,leesWerkrit,valideerWerkrit,werkritWachtOpMac,WERKDAGEN,type WerkritSchema} from '@/lib/werkrit-schema';
import {bewaarCanoniekWerkrit,leesCanoniekWerkrit,pasCanoniekWerkritToe,WERKRIT_CANONICAL_EVENT,type WerkritStand} from '@/lib/werkrit-sync';
import {useWorkBridgeStatus} from '@/lib/work-web-bridge-client';
export function WerkritInstellingen({account,native=true}:{account:string;native?:boolean}){
 const [schema,setSchema]=useState<WerkritSchema>(()=>leesWerkrit(account)??leegWerkrit()),[melding,setMelding]=useState(''),[bezig,setBezig]=useState(false);
 const verzoek=useRef<AbortController|null>(null),dirty=useRef(false),canoniek=useRef<WerkritStand|null>(null);
 const [macHerstel,setMacHerstel]=useState(false);
 const brug=useWorkBridgeStatus(native?undefined:account),online=native||brug.online&&brug.capabilities.includes('werkrit');
 useEffect(()=>()=>verzoek.current?.abort(),[]);
 useEffect(()=>{if(!online){if(!native)setMelding(werkritWachtOpMac(account)?'Lokaal bewaard, nog niet op je Mac opgeslagen.':'Mac tijdelijk niet beschikbaar.');return;}const c=new AbortController();const lees=()=>void leesCanoniekWerkrit(account,native,c.signal).then(stand=>{if(c.signal.aborted)return;canoniek.current=stand;if(dirty.current||verzoek.current)return;const toegepast=pasCanoniekWerkritToe(account,stand,native);if(toegepast){setSchema(stand.schema??leegWerkrit());setMelding('');setMacHerstel(false);}else if(werkritWachtOpMac(account)){setMelding('Lokale invoer nog niet op de Mac opgeslagen. Klik op Opslaan om te synchroniseren.');setMacHerstel(stand.ingesteld);}}).catch(()=>{if(!c.signal.aborted)setMelding('De werkrit op je Mac kon niet worden opgehaald.');});lees();if(native)window.addEventListener(WERKRIT_CANONICAL_EVENT,lees);return()=>{c.abort();window.removeEventListener(WERKRIT_CANONICAL_EVENT,lees);};},[account,native,online]);
 const toggle=(dag:number)=>{dirty.current=true;setSchema(s=>({...s,dagen:s.dagen.includes(dag)?s.dagen.filter(d=>d!==dag):[...s.dagen,dag]}));};
 const bewaar=async(waarde:WerkritSchema|null)=>{
  if(waarde){waarde=valideerWerkrit(waarde);if(!waarde){setMelding('Kies een volledig werkadres, werkdagen en aankomsttijd.');return;}}
  verzoek.current?.abort();const c=new AbortController();verzoek.current=c;setBezig(true);setMelding('');
  try{
   if(!native){bewaarWerkritMirror(account,waarde,false);if(!online){void brug.refresh();throw Error('offline');}}
   const stand=await bewaarCanoniekWerkrit(account,native,waarde,c.signal);if(c.signal.aborted)return;canoniek.current=stand;bewaarWerkritMirror(account,stand.schema,true);dirty.current=false;setSchema(stand.schema??leegWerkrit());setMacHerstel(false);setMelding(stand.schema?'Werkrit opgeslagen op je Mac.':'Automatische werkrit uitgeschakeld.');
  }catch{if(!c.signal.aborted){if(!native){setSchema(waarde??leegWerkrit());setMelding('Lokaal bewaard, maar nog niet op je Mac bevestigd. Klik opnieuw op Opslaan of wissen zodra de verbinding werkt.');}else setMelding('De werkrit kon niet op deze Mac worden opgeslagen. Probeer opnieuw.');}}
  finally{if(verzoek.current===c){verzoek.current=null;setBezig(false);}}
 };
 const opslaan=()=>void bewaar(schema);
 const wissen=()=>void bewaar(null);
 const herstel=()=>{const stand=canoniek.current;if(!stand?.ingesteld)return;pasCanoniekWerkritToe(account,stand,native,true);dirty.current=false;setSchema(stand.schema??leegWerkrit());setMacHerstel(false);setMelding('Werkrit van je Mac geladen.');};
 const haalAdres=async()=>{if(!native)return;verzoek.current?.abort();const c=new AbortController();verzoek.current=c;setBezig(true);setMelding('');try{const r=await fetch('/native/werkrit/adres',{cache:'no-store',signal:AbortSignal.any([c.signal,AbortSignal.timeout(3500)])});const d=r.ok?await r.json():null;if(c.signal.aborted)return;if(typeof d?.adres==='string'&&d.adres.trim()){dirty.current=true;setSchema(s=>({...s,adres:d.adres}));setMelding('Bevestigd werkadres ingevuld. Sla op om de werkrit te activeren.');}else setMelding('Geen eenduidig werkadres in Het Brein. Vul het adres zelf in.');}catch{if(!c.signal.aborted)setMelding('Het werkadres kon niet lokaal worden opgehaald.');}finally{if(verzoek.current===c){verzoek.current=null;setBezig(false);}}};
 const input='w-full rounded-xl border border-[var(--line)] bg-[var(--glass-bg)] px-3 py-2 text-[14px] focus-ring';
 return <div className="space-y-4 px-4 py-4">
  <p className="text-[13px] text-[var(--muted)]">{native?'Op je gekozen werkdagen controleert Filemon je rit als een virtuele afspraak. Er wordt niets in je agenda gezet. Meldingen over files volgen alleen als een bevestigde vertraging je vertrektijd beïnvloedt.':'Je werkrit wordt op je Mac opgeslagen via de beveiligde verbinding. Filemon-bewaking draait op de Mac. Er wordt niets in je echte agenda gezet.'}</p>
  <label className="block text-[13px]">Werkadres<input className={input} value={schema.adres} maxLength={180} onChange={e=>{dirty.current=true;setSchema(s=>({...s,adres:e.target.value}));setMelding('');}} placeholder="Straat 1, postcode Plaats" autoComplete="off"/></label>
  {native&&<button type="button" className="focus-ring rounded-lg px-2 py-1 text-[13px] underline" disabled={bezig} onClick={()=>void haalAdres()}>Gebruik bestaand werkadres uit Het Brein</button>}
  <fieldset className="space-y-2"><legend className="text-[13px]">Werkdagen</legend><div className="flex gap-3 flex-wrap">{WERKDAGEN.map(d=><label key={d.dag} className="flex items-center gap-1 text-[14px]"><input type="checkbox" checked={schema.dagen.includes(d.dag)} onChange={()=>toggle(d.dag)}/>{d.label}</label>)}</div></fieldset>
  <label className="block text-[13px]">Gewenste aankomsttijd (Nederlandse tijd)<input className={input} type="time" required value={schema.aankomst} onChange={e=>{dirty.current=true;setSchema(s=>({...s,aankomst:e.target.value}));}}/></label>
  <div className="flex gap-3"><button type="button" className="glass-float focus-ring rounded-lg px-4 py-2 text-[13px]" disabled={bezig||!valideerWerkrit(schema)} onClick={opslaan}>Opslaan</button><button type="button" className="focus-ring rounded-lg px-3 py-2 text-[13px]" disabled={bezig} onClick={wissen}>Werkrit uitschakelen</button>{macHerstel&&<button type="button" className="focus-ring rounded-lg px-3 py-2 text-[13px]" disabled={bezig} onClick={herstel}>Gebruik werkrit van Mac</button>}</div>
  {melding&&<p role="status" className="text-[13px] text-[var(--muted)]">{melding}</p>}
 </div>;
}
