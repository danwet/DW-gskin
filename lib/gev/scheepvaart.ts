import type {KaartSnapshot,KaartPuntData} from './focus-layer-data';

/** The native endpoint exposes only coarse anonymous, civil ship points.
 * Times are supplied by the source, not fabricated by the refresh timer.
 * Norwegian Coastal Administration/Kystverket, NLOD 1.0; modified below.
 * This is a limited informational layer, not a navigation service.
 */
export function parseScheepvaart(data:unknown,now=Date.now()):KaartSnapshot{
 const d=data as {n?:unknown;punten?:unknown};
 if(!d||!Array.isArray(d.punten)||!Number.isInteger(d.n)||Number(d.n)<d.punten.length||d.punten.length>1600)throw Error('Geen actuele AIS-stand');
 const labels:Record<string,string>={passagier:'Passagiersschip',vracht:'Vrachtschip',tanker:'Tanker'};
 const punten:KaartPuntData[]=[];let tijd=0;
 for(const [i,p] of d.punten.entries()){
  if(!p||typeof p!=='object'||typeof p.soort!=='string'||!Object.hasOwn(labels,p.soort)||typeof p.tijd!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z?$/.test(p.tijd))continue;
  const gemetenOp=Date.parse(p.tijd.endsWith('Z')?p.tijd:p.tijd+'Z');
  if(!Number.isFinite(gemetenOp)||gemetenOp>now+60_000||now-gemetenOp>600_000)continue;
  if(typeof p.lat!=='number'||typeof p.lon!=='number'||!Number.isFinite(p.lat)||!Number.isFinite(p.lon)||p.lat<50||p.lat>83||p.lon< -20||p.lon>45)continue;
  // Validate again and round the display point. Do not retain source identity
  // or predict positions from course/speed. No trails or per-ship tracking.
  const label=labels[p.soort];
  const snelheid=typeof p.snelheidKmh==='number'&&Number.isFinite(p.snelheidKmh)&&p.snelheidKmh>=0&&p.snelheidKmh<=130?Math.round(p.snelheidKmh):null;
  const gemeten=new Date(gemetenOp).toLocaleTimeString('nl-NL',{hour:'2-digit',minute:'2-digit'});
  punten.push({id:'civiel-'+i,label,lat:Math.round(p.lat*1000)/1000,lon:Math.round(p.lon*1000)/1000,detail:'Noorse AIS-bron · laatste melding '+gemeten+(snelheid===null?'':' · '+snelheid+' km/u')+' · indicatief',gemetenOp,kleur:p.soort==='passagier'?'#86d2ec':p.soort==='tanker'?'#a6b0e8':'#70bec5'});
  tijd=Math.max(tijd,gemetenOp);
 }
 if(Number(d.n)>0&&!tijd)throw Error('Geen actuele AIS-stand');
 return {punten,tijd:tijd||now,status:punten.length+' civiele schepen · Noorse wateren · ≤10 min oud'+(Number(d.n)>1600?' · weergave begrensd':'')+' · indicatief'};
}
