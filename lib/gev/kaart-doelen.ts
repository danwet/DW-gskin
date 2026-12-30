import {STARTWERELD_HOOGTE} from './kaart-wereld-rust';
import type {KaartDoel,KaartPunt} from './focus-viewer';
export function geldigPunt(v:unknown):v is KaartPunt {
 if(!v||typeof v!=='object')return false;
 const p=v as KaartPunt;return Number.isFinite(p.lat)&&p.lat>=-90&&p.lat<=90&&Number.isFinite(p.lon)&&p.lon>=-180&&p.lon<=180;
}
const WERELD:KaartDoel={lat:25,lon:8,hoogte:18000000,label:'Wereld'};
export const STARTWERELD:KaartDoel={...WERELD,hoogte:STARTWERELD_HOOGTE};
export const rustDoel=(p:KaartPunt|null):KaartDoel=>p?{...p,hoogte:120000,label:'Mijn omgeving'}:{...STARTWERELD};
export const kaartWereld=()=>({...WERELD});
