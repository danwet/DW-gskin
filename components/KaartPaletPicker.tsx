"use client";
import {useEffect,useId,useState,useSyncExternalStore} from 'react';
import {Check,Map,RotateCcw} from 'lucide-react';
import type {Settings} from '@/lib/types';
import {KAART_PALETTEN,KAART_PALET_EVENT,kaartPaletKleurenVoorModus,bewaarKaartPalet,geldigKaartPalet,leesKaartPalet,zoekKaartPalet,type KaartPaletId,type KaartPaletKleuren,type KaartPaletEvent} from '@/lib/gev/kaart-palet';
import './KaartPaletPicker.css';

function systemDark(){return typeof window!=='undefined'&&window.matchMedia('(prefers-color-scheme: dark)').matches;}
function subscribeTheme(update:()=>void){const query=window.matchMedia('(prefers-color-scheme: dark)');query.addEventListener('change',update);return()=>query.removeEventListener('change',update);}
const identity=(s:string)=>s.trim().toLowerCase();

// A deliberately schematic color preview, not a second map or a remote tile.
// All nine colors are the actual active variant of the selected map palette.
function PaletVoorbeeld({kleuren:c}:{kleuren:KaartPaletKleuren}){
 return <svg className="focus-palet-preview" viewBox="0 0 200 94" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
   <rect width="200" height="94" fill={c.land}/>
   <path d="M0 0H44L50 9 44 31 33 49 37 66 27 94H0Z" fill={c.water}/>
   <path d="M48 4L66 8 81 24 68 39 48 32 45 18Z M143 57L165 50 193 65 200 94H145L133 76Z" fill={c.park}/>
   <path d="M83 3L105 4 113 20 94 27 79 15Z M116 4L147 0 154 15 134 27 116 22Z M162 4L197 4 199 20 178 31 157 19Z M79 38L99 31 111 47 91 55Z M115 32L137 35 143 53 120 62 108 48Z M148 31L167 36 183 32 197 44 181 55 158 45Z M50 59L72 51 84 66 73 87 49 86Z M90 64L108 55 127 72 118 92 87 92Z" fill={c.block}/>
   <path d="M62 43L75 35 81 45 70 53 54 50Z M104 9L111 15 111 22 101 20Z M167 60L190 62 191 76 170 81 160 69Z M121 67L133 62 136 77 127 84Z" fill={c.block2}/>
   <g fill="none" stroke={c.minor} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M56 2L83 34 104 59 122 94 M76 0L104 32 136 56 160 94 M102 1L128 32 156 50 197 71 M139 0L156 24 186 41 200 52 M45 45L70 68 103 90 M44 78L68 88 76 94"/>
    <path d="M45 32L86 21 128 14 164 5 M45 49L79 41 127 31 170 24 200 14 M43 66L83 60 124 48 175 39 200 37 M34 89L81 79 117 67 155 59 200 54"/>
   </g>
   <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    <path d="M36 94L55 70 75 55 108 43 139 33 164 22 200 19" stroke={c.road} strokeWidth="5.6"/>
    <path d="M92 -4L111 26 133 47 156 66 191 98" stroke={c.road} strokeWidth="4.3"/>
    <path d="M44 21C62 27 72 30 88 35S116 47 139 53 177 59 200 66" stroke={c.artery} strokeWidth="4.8"/>
    <path d="M36 47L48 42" stroke={c.road} strokeWidth="3.5"/>
   </g>
   <g fill={c.place} fontSize="7" fontFamily="system-ui,sans-serif" fontWeight="650">
    <circle cx="111" cy="45" r="2.4"/><text x="116" y="41">Centrum</text>
    <text x="59" y="19" fontSize="5.5">Park</text>
    <text x="171" y="64" fontSize="5.5">N9</text>
   </g>
 </svg>;
}

export default function KaartPaletPicker({account,theme}:{account:string;theme:Settings['theme']}){
 const groep=useId(),owner=identity(account);
 const [keuze,zetKeuze]=useState<{owner:string;id:KaartPaletId|null}>({owner:'',id:null});
 const systeemDonker=useSyncExternalStore(subscribeTheme,systemDark,()=>false);
 const donker=theme==='dark'||theme==='system'&&systeemDonker;
 const id=keuze.owner===owner?keuze.id:null;
 const geselecteerd=zoekKaartPalet(id);
 useEffect(()=>{
  if(!owner)return;
  const lees=()=>zetKeuze({owner,id:leesKaartPalet(account)});
  lees();
  const lokaal=(e:Event)=>{
   const detail=(e as CustomEvent<KaartPaletEvent>).detail;
   if(detail&&typeof detail.account==='string'&&identity(detail.account)===owner&&(detail.id===null||geldigKaartPalet(detail.id)))zetKeuze({owner,id:detail.id});
  };
  window.addEventListener(KAART_PALET_EVENT,lokaal);window.addEventListener('storage',lees);
  return()=>{window.removeEventListener(KAART_PALET_EVENT,lokaal);window.removeEventListener('storage',lees);};
 },[account,owner]);
 const kies=(palet:KaartPaletId|null)=>{
  if(!owner)return;
  zetKeuze({owner,id:palet});bewaarKaartPalet(account,palet);
 };
 if(!owner)return null;
 return <section className="focus-palet" aria-labelledby={groep+'-titel'} data-kaart-palet-picker="">
  <h2 className="focus-settings-section-title" id={groep+'-titel'}>Kaartkleuren</h2>
  <div className="focus-settings-card focus-palet-card">
   <header className="focus-palet-kop">
    <span className="focus-palet-mapicon" aria-hidden="true"><Map size={23} strokeWidth={1.6}/></span>
    <div><h3>De kaart in jouw stijl</h3><p>Kies een kleurenpalet voor de stratenkaart. De lichte en donkere variant horen bij elkaar.</p></div>
    <span className="focus-palet-modus" data-kaart-preview-mode={donker?'donker':'licht'}>{donker?'Donkere':'Lichte'} voorvertoning</span>
   </header>
   <div className="focus-palet-toolbar">
    <p aria-live="polite" className="focus-palet-status"><span>Actief</span><strong>{geselecteerd?.naam??'Huidige kaart'}</strong>{!geselecteerd&&<small> · Nog geen palet gekozen</small>}</p>
    {geselecteerd&&<button type="button" className="focus-palet-terug focus-ring" onClick={()=>kies(null)}><RotateCcw size={13} aria-hidden="true"/> Huidige kaart herstellen</button>}
   </div>
   <fieldset className="focus-palet-grid">
    <legend className="sr-only">Kies een kaartkleurenpalet</legend>
    {KAART_PALETTEN.map(p=>{
     const actief=id===p.id;
     return <label key={p.id} className={'focus-palet-optie'+(actief?' is-selected':'')}>
      <input type="radio" name={groep+'-palet'} value={p.id} checked={actief} aria-label={p.naam} aria-describedby={groep+'-desc-'+p.id} onChange={()=>kies(p.id)}/>
      <div className="focus-palet-afbeelding"><PaletVoorbeeld kleuren={kaartPaletKleurenVoorModus(p,donker,true)}/><span className="focus-palet-radio" aria-hidden="true">{actief&&<Check size={12} strokeWidth={2.5}/>}</span></div>
      <div className="focus-palet-copy"><strong>{p.naam}</strong><small id={groep+'-desc-'+p.id}>{p.omschrijving}</small></div>
     </label>;
    })}
   </fieldset>
   <footer className="focus-palet-voet"><span>Voorbeeldkleuren, geen extra kaartverkeer.</span><span>Je keuze wordt op dit apparaat bij je account bewaard.</span></footer>
  </div>
 </section>;
}
