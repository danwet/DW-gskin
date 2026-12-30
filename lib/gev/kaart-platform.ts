/** A browser viewport is not a native Mac runtime. Keep public visual
 * capabilities separate from the local assistant, GPS and data endpoints. */
export type KaartPlatform='native'|'web';
export const WEB_KAART_MIN_BREEDTE=1024;
export const kaartBreedGenoeg=(breedte:number)=>Number.isFinite(breedte)&&breedte>=WEB_KAART_MIN_BREEDTE;
const WEB_BRUG_LAGEN=new Set(['satellieten','iss','vliegtuigen','ov','scheepvaart','verkeer','radar','wind','onweer','luchtkwaliteit','aardbevingen','natuurbranden','vulkanen','zware_stormen']);
/** A live layer is a narrow read capability, not a general native runtime. */
export const kaartLaagBeschikbaar=(platform:KaartPlatform,id:string,bridgeOnline=false)=>platform==='native'||id==='dag_nacht'||bridgeOnline&&WEB_BRUG_LAGEN.has(id);
export const kaartActieBeschikbaar=(platform:KaartPlatform,actie:string)=>platform==='native'||['open','sluit','basis','laag','wereld','omgeving','zoom_in','zoom_uit'].includes(actie);

/** Installed touch-first PWA retains the mobile UI, even at iPad widths. */
export function webKaartToegestaan(){
 if(typeof window==='undefined'||(typeof document!=='undefined'&&document.documentElement.hasAttribute('data-focus-private')))return false;
 const iosStandalone=(navigator as Navigator&{standalone?:boolean}).standalone===true;
 const touchStandalone=window.matchMedia('(display-mode: standalone)').matches&&window.matchMedia('(pointer: coarse)').matches;
 return !iosStandalone&&!touchStandalone&&window.matchMedia('(min-width: 1024px)').matches;
}
