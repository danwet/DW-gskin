/** Only public trip/route identifiers for a local exact static join; never
 * expose these internal identifiers or fleet numbers in the popup. */
export type OvPopupBron={routeId:string|null;tripId:string|null;realtimeTripId:string|null;destination:string|null};
export type OvPopupMetadata={line:string|null;destination:string|null;carrier:string|null};
const tekst=(v:unknown,n=120):string|null=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=n&&!/[\u0000-\u001f\u007f]/.test(v)?v.trim():null;
export const ovPubliekeTekst=tekst;
export function leesOvMetadata(v:unknown):OvPopupMetadata|null{if(!v||typeof v!=='object')return null;const p=v as Record<string,unknown>;return {line:tekst(p.line,40),destination:tekst(p.destination),carrier:tekst(p.carrier)};}
export function ovPopupRegels(bron:OvPopupBron|null|undefined,meta:OvPopupMetadata|null|undefined){const lijn=tekst(meta?.line,40);return {title:lijn?(/^lijn\s/i.test(lijn)?lijn:'Lijn '+lijn):'Lijn onbekend',destination:tekst(bron?.destination)??tekst(meta?.destination)??'Bestemming onbekend',carrier:tekst(meta?.carrier)??'Vervoerder onbekend'};}
