/** One local probe during the last quarter-second of the existing rest flight.
 * Do not release the paper wall just because a timer fired: the real camera
 * must already be close to the intended centre and altitude. */
export const RUST_VLUCHT_SEC=2.1;
export const RUST_OVERLAP_MS=250;
type Stand={lat:number;lon:number;hoogte:number;richting?:number;helling?:number};
const afstand=(a:Stand,b:Stand)=>Math.hypot(a.lat-b.lat,(((a.lon-b.lon+540)%360)-180)*Math.cos(b.lat*Math.PI/180));
export function rustVluchtBijnaKlaar(van:Stand,huidig:Stand,doel:Stand):boolean{
 if([van,huidig,doel].some(p=>!Number.isFinite(p.lat)||!Number.isFinite(p.lon)||!Number.isFinite(p.hoogte)||p.hoogte<=0))return false;
 const centrumGrens=Math.max(.003,Math.min(.15,afstand(van,doel)*.12));
 const hoogteGrens=Math.max(.025,Math.min(.15,Math.abs(Math.log(van.hoogte/doel.hoogte))*.18));
 const richtingOk=huidig.richting===undefined||Math.abs(((huidig.richting+540)%360)-180)<=10;
 const hellingOk=huidig.helling===undefined||Math.abs(huidig.helling)<=8;
 return richtingOk&&hellingOk&&afstand(huidig,doel)<=centrumGrens&&Math.abs(Math.log(huidig.hoogte/doel.hoogte))<=hoogteGrens;
}
