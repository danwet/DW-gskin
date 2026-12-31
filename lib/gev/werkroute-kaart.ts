// Account-bound in-memory bridge to the native Mac map. Never calls a network
// route provider, persists coordinates, or returns geometry to speech.
export type WerkrouteLijn=Array<[number,number]>;
export const WERKROUTE_EVENT='gskin:kaart-werkroute';
export type WerkrouteEvent={account:string;bestemming?:string;lijn:WerkrouteLijn;signal:AbortSignal;antwoord:(getoond:boolean)=>void};
export function valideerWerkroute(raw:unknown):WerkrouteLijn|null{
  if(!Array.isArray(raw)||raw.length<2||raw.length>16384)return null;
  const lijn:WerkrouteLijn=[];
  for(const p of raw){
    if(!Array.isArray(p)||p.length!==2||typeof p[0]!=='number'||typeof p[1]!=='number'||!Number.isFinite(p[0])||!Number.isFinite(p[1])||Math.abs(p[0])>180||Math.abs(p[1])>90)return null;
    lijn.push([p[0],p[1]]);
  }
  if(!lijn.some(p=>p[0]!==lijn[0][0]||p[1]!==lijn[0][1]))return null;
  return lijn;
}
export function werkrouteKader(lijn:WerkrouteLijn){
  let west=180,east=-180,south=90,north=-90;
  for(const [lon,lat] of lijn){west=Math.min(west,lon);east=Math.max(east,lon);south=Math.min(south,lat);north=Math.max(north,lat);}
  // An ordinary road route across this unsupported discontinuity must not
  // accidentally zoom out to the other side of the globe.
  if(east-west>180)return null;
  const lonMarge=Math.max(.012,(east-west)*.23),latMarge=Math.max(.008,(north-south)*.23);
  return {west:Math.max(-180,west-lonMarge),east:Math.min(180,east+lonMarge),south:Math.max(-89.99,south-latMarge),north:Math.min(89.99,north+latMarge)};
}
export function toonLokaleWerkroute(account:string,raw:unknown,signal:AbortSignal,bestemming?:string):Promise<boolean>{
  const lijn=valideerWerkroute(raw);
  if(!account||!lijn||!werkrouteKader(lijn)||signal.aborted)return Promise.resolve(false);
  return new Promise(resolve=>{
    let done=false;
    const finish=(getoond:boolean)=>{if(done)return;done=true;signal.removeEventListener('abort',cancel);resolve(getoond===true&&!signal.aborted);};
    const cancel=()=>finish(false);
    signal.addEventListener('abort',cancel,{once:true});
    window.dispatchEvent(new CustomEvent<WerkrouteEvent>(WERKROUTE_EVENT,{detail:{account,...(bestemming?{bestemming}:{}),lijn,signal,antwoord:finish}}));
  });
}

// Only the bounded numeric duration is allowed into the speech result; the
// map geometry/address cannot become part of this exact text.
export function werkrouteMeldtekst(getoond:boolean,minuten:unknown):string{
 const geldig=typeof minuten==='number'&&Number.isInteger(minuten)&&minuten>=1&&minuten<=360;
 const ritduur=geldig?`Volgens Apple Maps duurt de rit nu ongeveer ${minuten} ${minuten===1?'minuut':'minuten'}.`:"Ik kon de actuele reistijd niet betrouwbaar bepalen.";
 return getoond?`Ik heb de route naar je werk op de kaart getoond. ${ritduur}`:`Ik heb je werkroute berekend, maar kon de kaart niet tonen. ${ritduur} Open het Focus-dashboard en probeer opnieuw.`;
}
