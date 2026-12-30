import type {AfvalInstellingen,AfvalBakId} from './afvalkalender';
import type {PhonicBronResultaat} from './phonic-live';
const key=(account:string)=>'gskin-hvc-local-v1:'+account.trim().toLowerCase();
const namen:Record<string,string>={papier:'Blauwe bak',plastic:'Grijze bak',gft:'Groene bak'};
export function hvcConfig(v:unknown):AfvalInstellingen|null {
  if(!v||typeof v!=='object')return null;
  const a=v as AfvalInstellingen;
  try {const u=new URL(a.url);if(u.protocol!=='https:'||u.port||u.username||u.password||!['www.hvcgroep.nl','hvcgroep.nl'].includes(u.hostname))return null;}catch{return null;}
  if(typeof a.postcode!=='string'||typeof a.huisnummer!=='string'||!Array.isArray(a.bakken)||!a.bakken.every(x=>Object.hasOwn(namen,x)))return null;
  return {url:a.url,postcode:a.postcode,huisnummer:a.huisnummer,bakken:[...new Set(a.bakken)]};
}
export function leesHvcLokaal(account:string):AfvalInstellingen|null{if(!account)return null;try{return hvcConfig(JSON.parse(localStorage.getItem(key(account))??'null'));}catch{return null;}}
export function bewaarHvcLokaal(account:string,v:unknown):boolean{if(!account)return false;try{const cfg=hvcConfig(v);if(cfg){const text=JSON.stringify(cfg);localStorage.setItem(key(account),text);return localStorage.getItem(key(account))===text;}localStorage.removeItem(key(account));return localStorage.getItem(key(account))===null;}catch{return false;}}
export async function haalHvcLokaalAgenda(config:AfvalInstellingen,dag:string,fetcher=fetch,signaal?:AbortSignal):Promise<{datum:string;bakId:AfvalBakId}[]> {
  const cfg=hvcConfig(config);if(!cfg||!cfg.postcode.trim()||!cfg.huisnummer.trim()||!cfg.bakken.length)throw Error('Geen HVC-adres ingesteld.');
  const signal=signaal?AbortSignal.any([signaal,AbortSignal.timeout(26000)]):AbortSignal.timeout(26000);
  const r=await fetcher('/native/afval/agenda',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'same-origin',redirect:'error',signal,body:JSON.stringify({postcode:cfg.postcode,huisnummer:cfg.huisnummer,bakken:cfg.bakken,dag})});
  const data=await r.json();if(!r.ok||!Array.isArray(data.afspraken))throw Error('HVC niet bevestigd beschikbaar.');
  return data.afspraken.filter((a:any)=>typeof a?.datum==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(a.datum)&&cfg.bakken.includes(a.bakId)&&a.datum>=dag).map((a:any)=>({datum:a.datum,bakId:a.bakId})).sort((a:any,b:any)=>a.datum.localeCompare(b.datum));
}
const fout=(reden:string):PhonicBronResultaat=>({beschikbaar:false,reden});
export async function phonicAfval(config:AfvalInstellingen|null,periode:unknown,delen:boolean,nu=new Date(),fetcher=fetch):Promise<PhonicBronResultaat>{
  if(!delen)return fout('Focus-gegevens delen is uitgeschakeld.');
  if(!['vandaag','morgen','open'].includes(String(periode)))return fout('Ongeldige afvalperiode.');
  const cfg=hvcConfig(config);if(!cfg||!cfg.postcode.trim()||!cfg.huisnummer.trim()||!cfg.bakken.length)return fout('Geen lokaal HVC-adres beschikbaar. Dit is ontbrekende configuratie, geen privacyweigering: de eigenaar heeft toestemming voor de officiële HVC-raadpleging gegeven. Meld alleen dat de adreskoppeling ontbreekt; zoek niet via andere websites.');
  const dag=nu.toLocaleDateString('sv-SE',{timeZone:'Europe/Amsterdam'});
  const doel=new Date(dag+'T12:00:00Z');if(periode==='morgen')doel.setUTCDate(doel.getUTCDate()+1);
  try{
    const rows=await haalHvcLokaalAgenda(cfg,dag,fetcher);
    const items=periode==='open'?cfg.bakken.map(b=>({bak:namen[b],datum:rows.find((a:any)=>a.bakId===b)?.datum??null})):rows.filter((a:any)=>a.datum===doel.toISOString().slice(0,10)).map((a:any)=>({bak:namen[a.bakId],datum:a.datum}));
    return {beschikbaar:true,bron:'Officiële HVC-afvalkalender, zojuist opgehaald; null = geen datum bevestigd',dag,periode:String(periode),items};
  }catch{return fout('De officiële HVC-kalender kon niet betrouwbaar worden opgehaald. Geen datum bevestigd; zoek niet via een andere website.');}
}
