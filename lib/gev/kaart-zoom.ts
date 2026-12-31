/** Personal visual camera presets, in kilometres above the map. No GPS,
 * routes, provider calls, or server setting sync. */
export type KaartZoom={rust:number;straat:number};
export const KAART_ZOOM_STANDAARD:Readonly<KaartZoom>={rust:120,straat:7};
export const KAART_ZOOM_GRENZEN={rust:{min:1.5,max:300,step:.5},straat:{min:1.5,max:60,step:.1}} as const;
export const KAART_ZOOM_EVENT='focus:kaart-zoom';
export type KaartZoomEvent={account:string;zoom:KaartZoom};
const key=(account:string)=>'focus:kaart-zoom:v1:'+account.trim().toLowerCase();
function geldigVeld(v:unknown,veld:keyof KaartZoom):number{const b=KAART_ZOOM_GRENZEN[veld];return typeof v==='number'&&Number.isFinite(v)&&v>=b.min&&v<=b.max?Number((Math.round(v/b.step)*b.step).toFixed(3)):KAART_ZOOM_STANDAARD[veld];}
export function leesKaartZoom(account:string):KaartZoom{if(!account.trim())return {...KAART_ZOOM_STANDAARD};try{const v=JSON.parse(localStorage.getItem(key(account))??'null');return {rust:geldigVeld(v?.rust,'rust'),straat:geldigVeld(v?.straat,'straat')};}catch{return {...KAART_ZOOM_STANDAARD}}}
export function bewaarKaartZoom(account:string,zoom:KaartZoom):void{if(!account.trim())return;const waarde={rust:geldigVeld(zoom.rust,'rust'),straat:geldigVeld(zoom.straat,'straat')};try{localStorage.setItem(key(account),JSON.stringify(waarde))}catch{/* use defaults on next reload */}if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent<KaartZoomEvent>(KAART_ZOOM_EVENT,{detail:{account,zoom:waarde}}));}
export function normaleKaartHoogte(zoom:KaartZoom,basis:'kaart'|'satelliet',actief:boolean):number{return !actief?zoom.rust*1000:basis==='kaart'?zoom.straat*1000:36000;}
/** Only a genuine normal environment preset may get a street-mode
 * transition. A manual pan/zoom, route, or news camera remains untouched. */
export function isNormaleOmgeving(s:{hoogte:number;lat:number;lon:number},p:{lat:number;lon:number}|null,hoogte:number,label:string,actief:boolean,route:boolean):boolean{return actief&&!route&&!!p&&(label==='Mijn omgeving'||label==='Kaart')&&Math.abs(s.hoogte-hoogte)<=hoogte*.12&&Math.abs(s.lat-p.lat)<.02&&Math.abs(s.lon-p.lon)<.02;}

/** Equal slider travel means equal multiplicative height change (equal
 * vector zoom-level change), not almost all visible movement at one end. */
export const KAART_ZOOM_SLIDER_MAX=1000;
export const positieVoorKaartZoom=(veld:keyof KaartZoom,hoogte:number)=>{const b=KAART_ZOOM_GRENZEN[veld];const h=geldigVeld(hoogte,veld);return Math.round(KAART_ZOOM_SLIDER_MAX*Math.log(b.max/h)/Math.log(b.max/b.min));};
export const kaartZoomVoorPositie=(veld:keyof KaartZoom,positie:number)=>{const b=KAART_ZOOM_GRENZEN[veld];const p=Math.max(0,Math.min(KAART_ZOOM_SLIDER_MAX,Number.isFinite(positie)?positie:0))/KAART_ZOOM_SLIDER_MAX;return geldigVeld(Math.max(b.min,Math.min(b.max,b.max*(b.min/b.max)**p)),veld);};
