import type {KaartSnapshot} from './focus-layer-data';
// A local display preference, not a second feed or separate query. The same
// ordinary public aircraft snapshot supplies two broad visual categories.
export type VliegtuigZicht={civiel:boolean;militair:boolean};
export const STANDAARD_VLIEGTUIG_ZICHT:VliegtuigZicht={civiel:true,militair:true};
export function leesVliegtuigZicht(raw:unknown):VliegtuigZicht{
 if(!raw||typeof raw!=='object')return {...STANDAARD_VLIEGTUIG_ZICHT};
 const v=raw as Record<string,unknown>;return {civiel:typeof v.civiel==='boolean'?v.civiel:true,militair:typeof v.militair==='boolean'?v.militair:true};
}
export function filterVliegtuigZicht(data:KaartSnapshot,zicht:VliegtuigZicht):KaartSnapshot{
 return {...data,punten:data.punten.filter(p=>p.militair===true?zicht.militair:zicht.civiel)};
}
export function wisselVliegtuigZicht(actief:boolean,zicht:VliegtuigZicht,categorie:keyof VliegtuigZicht):VliegtuigZicht{
 const v=actief?zicht:{civiel:false,militair:false};return {...v,[categorie]:!v[categorie]};
}
