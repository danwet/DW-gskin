/** A fix received before the map's first style/render engine is ready must
 * remain pending, even when the next valid GPS sample has the same rounded
 * coordinates. No coordinates or location history live in this helper. */
export function beslisRustGps(s:{gewijzigd:boolean;wacht:boolean;gereed:boolean;actief:boolean;zichtbaar:boolean;geldig:boolean}):{wacht:boolean;vlieg:boolean}{
 if(!s.geldig||s.actief)return {wacht:false,vlieg:false};
 if(!s.gewijzigd&&!s.wacht)return {wacht:false,vlieg:false};
 if(!s.gereed||!s.zichtbaar)return {wacht:true,vlieg:false};
 return {wacht:false,vlieg:true};
}

/** Rounded, owner-scoped map centre only. Its timestamp is never renewed by
 * a failed GPS call, and it is not a route or weather position. */
export const RUST_GPS_MAX_AGE=15*60*1000;
export const RUST_GPS_LAST_KNOWN_MAX_AGE=60*60*1000;
type RustPunt={lat:number;lon:number};
export function maakRustGpsGeheugen(nu=()=>Date.now()){
 let eigenaar='',laatste:{punt:RustPunt;tijd:number;verouderd:boolean}|null=null;
 const eigenaarIs=(account:string)=>!!eigenaar&&eigenaar===account.trim().toLowerCase();
 const eigenaarWijzigen=(account:string)=>{const a=account.trim().toLowerCase();if(a!==eigenaar){eigenaar=a;laatste=null;}};
 const wis=()=>{laatste=null;};
 const onthoud=(account:string,punt:RustPunt)=>{if(!eigenaarIs(account)||!Number.isFinite(punt.lat)||!Number.isFinite(punt.lon)||Math.abs(punt.lat)>90||Math.abs(punt.lon)>180)return;laatste={punt:{lat:Math.round(punt.lat*100)/100,lon:Math.round(punt.lon*100)/100},tijd:nu(),verouderd:false};};
 const markeerVerouderd=(account:string)=>{if(eigenaarIs(account)&&laatste)laatste.verouderd=true;};
 const lees=(account:string):{punt:RustPunt;verouderd:boolean}|null=>{if(!eigenaarIs(account)||!laatste)return null;const leeftijd=nu()-laatste.tijd;if(leeftijd<0||leeftijd>=RUST_GPS_LAST_KNOWN_MAX_AGE){wis();return null;}return {punt:{...laatste.punt},verouderd:laatste.verouderd||leeftijd>=RUST_GPS_MAX_AGE};};
 const resterend=(account:string)=>eigenaarIs(account)&&laatste?Math.max(0,RUST_GPS_LAST_KNOWN_MAX_AGE-(nu()-laatste.tijd)):0;
 return {eigenaarWijzigen,wis,onthoud,markeerVerouderd,lees,resterend};
}
export const nativeRustGps=maakRustGpsGeheugen();
