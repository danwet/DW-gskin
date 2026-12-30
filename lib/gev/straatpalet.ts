/** A local colour grade for the base street imagery only. Cesium's imagery
 * shader applies brightness/contrast, hue (radians) and saturation per layer,
 * before the separate primitives, live overlays and labels are composited. */
export type ImageryGrade = {brightness:number;contrast:number;hue:number;saturation:number;gamma:number};
type Basis='kaart'|'satelliet';

export const STRAATPALET_LICHT:Readonly<ImageryGrade>=Object.freeze({
  brightness:.93,contrast:.86,hue:0,saturation:.68,gamma:1,
});
export const STRAATPALET_DONKER:Readonly<ImageryGrade>=Object.freeze({
  // Negative contrast inverts luminance around 50%, making original dark
  // street labels light/readable. Desaturate the complementary raster colours
  // for a quiet charcoal map, without a WebGL hue rotation or canvas filter.
  brightness:1,contrast:-.68,hue:0,saturation:.45,gamma:1,
});

const keys=['brightness','contrast','hue','saturation','gamma'] as const;
const snapshot=(layer:ImageryGrade):ImageryGrade=>({
  brightness:layer.brightness,contrast:layer.contrast,hue:layer.hue,saturation:layer.saturation,gamma:layer.gamma,
});

export function maakStraatPalet(requestRender:()=>void){
  let layer:ImageryGrade|null=null, basis:Basis='satelliet', origineel:ImageryGrade|null=null, actief=false, donker=false;
  const toepassen=()=>{
    if(!layer||!origineel)return;
    const target=basis==='kaart'&&actief?(donker?STRAATPALET_DONKER:STRAATPALET_LICHT):origineel;
    let veranderd=false;
    for(const k of keys)if(layer[k]!==target[k]){layer[k]=target[k];veranderd=true;}
    if(veranderd)requestRender();
  };
  return {
    // Bind only the actual new base layer, never a radar or route overlay.
    bind:(next:ImageryGrade,actual:Basis)=>{layer=next;basis=actual;origineel=snapshot(next);toepassen();},
    modus:(isActief:boolean,isDonker:boolean)=>{actief=isActief;donker=isDonker;toepassen();},
    stop:()=>{actief=false;toepassen();layer=null;origineel=null;},
  };
}
