/** A fix received before the map's first style/render engine is ready must
 * remain pending, even when the next valid GPS sample has the same rounded
 * coordinates. No coordinates or location history live in this helper. */
export function beslisRustGps(s:{gewijzigd:boolean;wacht:boolean;gereed:boolean;actief:boolean;zichtbaar:boolean;geldig:boolean}):{wacht:boolean;vlieg:boolean}{
 if(!s.geldig||s.actief)return {wacht:false,vlieg:false};
 if(!s.gewijzigd&&!s.wacht)return {wacht:false,vlieg:false};
 if(!s.gereed||!s.zichtbaar)return {wacht:true,vlieg:false};
 return {wacht:false,vlieg:true};
}
