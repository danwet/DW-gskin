import {valideerWerkroute,werkrouteKader,type WerkrouteLijn} from './werkroute-kaart';
export type WebWerkrouteStart={lat:number;lon:number};
export function webWerkrouteStart(lat:unknown,lon:unknown):WebWerkrouteStart|null{
 if(typeof lat!=='number'||typeof lon!=='number'||!Number.isFinite(lat)||!Number.isFinite(lon)||lat<50.6||lat>53.7||lon<3.2||lon>7.3)return null;
 return {lat:Math.round(lat*1000)/1000,lon:Math.round(lon*1000)/1000};
}
export function leesWebWerkroute(v:unknown,start:WebWerkrouteStart,nu=Date.now()):{minuten:number;lijn:WerkrouteLijn}|null{
 if(!v||typeof v!=='object')return null;
 const d=v as Record<string,unknown>,tijd=d.tijd,minuten=d.minuten;
 if(typeof tijd!=='number'||!Number.isFinite(tijd)||tijd<nu-5*60_000||tijd>nu+2*60_000||typeof minuten!=='number'||!Number.isInteger(minuten)||minuten<1||minuten>360)return null;
 const lijn=valideerWerkroute(d.lijn);if(!lijn||!werkrouteKader(lijn))return null;
 // Route must start near the requested coarse browser location, never the
 // Mac's unrelated coordinate. Reject implausible start points.
 const [lon,lat]=lijn[0],distanceKm=Math.hypot((lat-start.lat)*111,(lon-start.lon)*111*Math.cos(start.lat*Math.PI/180));
 if(!Number.isFinite(distanceKm)||distanceKm>5)return null;
 return {minuten,lijn};
}
export function vraagWebWerkrouteStart(signal:AbortSignal):Promise<WebWerkrouteStart>{
 return new Promise((resolve,reject)=>{
  signal.throwIfAborted();if(!navigator.geolocation){reject(Error('Locatie is niet beschikbaar in deze browser.'));return;}
  let klaar=false;const finish=(p:WebWerkrouteStart|null,e?:Error)=>{if(klaar)return;klaar=true;signal.removeEventListener('abort',cancel);if(p)resolve(p);else reject(e??Error('Geen geldige Nederlandse locatie voor deze werkroute.'));};
  const cancel=()=>finish(null,signal.reason instanceof Error?signal.reason:Error('Route geannuleerd.'));
  signal.addEventListener('abort',cancel,{once:true});
  // Start directly in the explicit click gesture; denied permission cannot
  // produce a bridge request, and there is no Mac location fallback.
  navigator.geolocation.getCurrentPosition(p=>finish(webWerkrouteStart(p.coords.latitude,p.coords.longitude)),error=>finish(null,Error(error.code===1?'Geen locatietoegang. Sta locatie toe in de site-instellingen van je browser.':'Locatie niet beschikbaar. Werkroute niet opgevraagd.')),{enableHighAccuracy:false,timeout:6000,maximumAge:0});
 });
}
