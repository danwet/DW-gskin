/** Only these source IDs are shared with the Mac broker. Browser-side
 * layer aliases are resolved first, so three EONET layers use one source. */
export const KAART_BRUG_BRONNEN=['iss','satellieten','vliegtuigen','ov','scheepvaart','verkeer','natuurgebeurtenissen','aardbevingen','radar','weer','luchtkwaliteit'] as const;
export type KaartBrugBron=typeof KAART_BRUG_BRONNEN[number];
export type KaartBrugLees=(laag:KaartBrugBron,signal:AbortSignal)=>Promise<unknown>;
const MAX_BRON_BYTES=2_000_000;
export function decodeerBrugKaartlaag(v:unknown,laag:KaartBrugBron,signal:AbortSignal,nu=Date.now()):Uint8Array{
 signal.throwIfAborted();
 if(!KAART_BRUG_BRONNEN.includes(laag)||!v||typeof v!=='object')throw Error('Ongeldig kaartantwoord van de werkbrug');
 const d=v as Record<string,unknown>,tekst=d.bytes,tijd=d.tijd;
 if(d.layer!==laag||typeof tijd!=='number'||!Number.isFinite(tijd)||tijd<nu-5*60_000||tijd>nu+2*60_000||typeof tekst!=='string'||!tekst.length||tekst.length>Math.ceil(MAX_BRON_BYTES/3)*4||tekst.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(tekst))throw Error('Ongeldig of verlopen kaartantwoord van de werkbrug');
 let raw:string;
 try{raw=atob(tekst)}catch{throw Error('Ongeldig kaartbestand van de werkbrug')}
 if(!raw.length||raw.length>MAX_BRON_BYTES)throw Error('Kaartbestand van de werkbrug te groot');
 const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
 signal.throwIfAborted();return bytes;
}

/** The aliases for weather and nature use a single response per source, even
 * when independently enabled. Keep only a tiny, in-memory lease; no storage,
 * cross-account cache or provider fallback. The factory belongs to one open
 * map session and is discarded when capability goes offline. */
export function maakKaartBrugLees(lees:KaartBrugLees):KaartBrugLees{
 type Entry={taak:Promise<unknown>;controller:AbortController;tijd:number;klaar:boolean;lezers:number};
 const cache=new Map<KaartBrugBron,Entry>();
 return (laag,signal)=>{
  signal.throwIfAborted();if(!KAART_BRUG_BRONNEN.includes(laag))return Promise.reject(Error('Onbekende werkbrugbron'));
  const nu=Date.now();let entry=cache.get(laag);
  if(!entry||nu-entry.tijd>=60_000||entry.controller.signal.aborted){
   const nieuw:Entry={taak:Promise.resolve(null),controller:new AbortController(),tijd:nu,klaar:false,lezers:0};
   nieuw.taak=Promise.resolve().then(()=>lees(laag,nieuw.controller.signal)).then(v=>{nieuw.klaar=true;nieuw.tijd=Date.now();return v;},e=>{if(cache.get(laag)===nieuw)cache.delete(laag);throw e;});
   cache.set(laag,nieuw);entry=nieuw;
  }
  const gedeeld=entry;gedeeld.lezers++;
  return new Promise((resolve,reject)=>{
   let klaar=false;
   const finish=()=>{if(klaar)return false;klaar=true;signal.removeEventListener('abort',cancel);gedeeld.lezers--;if(!gedeeld.lezers&&!gedeeld.klaar){gedeeld.controller.abort();if(cache.get(laag)===gedeeld)cache.delete(laag);}return true;};
   const cancel=()=>{if(finish())reject(signal.reason??Error('Kaartlezing geannuleerd'));};
   signal.addEventListener('abort',cancel,{once:true});
   gedeeld.taak.then(v=>{if(finish())resolve(v);},e=>{if(finish())reject(e);});
   if(signal.aborted)cancel();
  });
 };
}

/** Coarse, ephemeral map centre only; never supplied to a work route. */
export function leesMacKaartLocatie(v:unknown,nu=Date.now()):{lat:number;lon:number}|null{
 if(!v||typeof v!=='object')return null;const p=v as Record<string,unknown>;
 const {lat,lon,tijd}=p;
 if(typeof lat!=='number'||typeof lon!=='number'||typeof tijd!=='number'||![lat,lon,tijd].every(Number.isFinite)||Math.abs(lat)>90||Math.abs(lon)>180||Math.abs(lat-Math.round(lat*100)/100)>1e-10||Math.abs(lon-Math.round(lon*100)/100)>1e-10||tijd<nu-900000||tijd>nu+120000)return null;
 return {lat,lon};
}
