/** Bound the browser's real drawing-buffer density to 1.5 device pixels per
 * CSS pixel. Cesium must use devicePixelRatio itself for this to be correct. */
export const WEB_KAART_DPR_CAP=1.5;
export function webKaartRenderSchaal(dpr:number):number{
 const ratio=Number.isFinite(dpr)&&dpr>0?dpr:1;
 return Math.min(1,WEB_KAART_DPR_CAP/ratio);
}
