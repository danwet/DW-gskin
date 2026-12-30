import type {KaartPuntData,KaartSnapshot} from './focus-layer-data';

/** NASA EONET's open-event catalogue, not a sensor feed or a safety warning. */
export type NatuurLaag='natuurbranden'|'vulkanen'|'zware_stormen';
const categorie:Record<NatuurLaag,{id:string;dagen:number}>={
  natuurbranden:{id:'wildfires',dagen:30},
  vulkanen:{id:'volcanoes',dagen:30},
  zware_stormen:{id:'severeStorms',dagen:7},
};
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const clean=(v:unknown,n=120)=>typeof v==='string'?v.replace(/[\p{Cc}<>]/gu,' ').replace(/\s+/gu,' ').trim().slice(0,n):'';
const date=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(v)?Date.parse(v):NaN;
const day=86_400_000;
const tijdtekst=(t:number)=>new Intl.DateTimeFormat('nl-NL',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(t));
/** Latest dated source point only. Never extrapolate, invent a centroid,
 * assert an event is currently burning/erupting, or select an older point
 * when the latest geometry is an unsupported polygon. */
export function parseNatuurEvents(d:unknown,id:NatuurLaag,now=Date.now()):KaartSnapshot{
  if(!record(d)||!Array.isArray(d.events)||!Number.isFinite(now))throw Error('Geen NASA EONET-stand');
  const cfg=categorie[id];const gevonden=new Map<string,KaartPuntData>();
  for(const a of d.events.slice(0,2000)){
    if(!record(a)||a.closed!==null||!Array.isArray(a.categories)||!a.categories.some(c=>record(c)&&c.id===cfg.id)||!Array.isArray(a.geometry))continue;
    if(!Array.isArray(a.sources)||!a.sources.some(s=>record(s)&&clean(s.id,50)&&typeof s.url==='string'&&/^https?:\/\//i.test(s.url)))continue;
    const eventId=clean(a.id,80),label=clean(a.title,120);
    if(!eventId||!label||!/^[-A-Za-z0-9_]+$/.test(eventId))continue;
    let latest:Record<string,unknown>|null=null,t=-Infinity;
    for(const g of a.geometry){
      if(!record(g))continue;
      const ms=date(g.date);if(!Number.isFinite(ms)||ms>now+120_000||ms<t)continue;
      latest=g;t=ms;
    }
    if(!latest||now-t>cfg.dagen*day||latest.type!=='Point'||!Array.isArray(latest.coordinates)||latest.coordinates.length!==2)continue;
    const [lon,lat]=latest.coordinates;
    if(typeof lat!=='number'||typeof lon!=='number'||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)continue;
    // The EONET catalogue intentionally leaves certain volcanic events open
    // weeks after their last report. The timestamp is the source observation
    // date, not the current snapshot/request timestamp.
    let detail='NASA EONET · Open volgens de bron · Laatste bronlocatie '+tijdtekst(t)+' (UTC) · Geen live meting';
    if(id==='natuurbranden'&&/prescribed\s+(?:fire|burn)|\bcontrolled\s+burn\b|\brx\b/i.test(label))detail+=' · Geplande brand volgens brontitel';
    const old=gevonden.get(eventId);
    if(!old||(old.gemetenOp??0)<t)gevonden.set(eventId,{id:eventId,lat,lon,label,detail,gemetenOp:t});
  }
  return {tijd:now,punten:[...gevonden.values()].sort((a,b)=>(b.gemetenOp??0)-(a.gemetenOp??0))};
}
