import type {ImageryTypes,OpenStreetMapImageryProvider,Request} from '@cesium/engine';
import type {KaartRasterLut} from './kaart-palet-raster';
import {kleurTegel} from './kaart-palet-raster';
type RawTile={w:number;h:number;data:Uint8ClampedArray};
/** Map-session-only raw tile lease: 48–64 × 256px RGBA, maximum ~16MB. */
export class KaartRuweTegels{
 private tiles=new Map<string,RawTile>();private limit:number;
 constructor(limit=56){this.limit=Math.max(1,Math.min(64,limit));}
 get(key:string){const value=this.tiles.get(key);if(value){this.tiles.delete(key);this.tiles.set(key,value);}return value;}
 set(key:string,value:RawTile){if(value.w!==256||value.h!==256||value.data.length!==256*256*4)return;this.tiles.delete(key);this.tiles.set(key,value);while(this.tiles.size>this.limit)this.tiles.delete(this.tiles.keys().next().value!);}
 clear(){this.tiles.clear();}
 get size(){return this.tiles.size;}
}
/** Yield between individual canvas transforms rather than blocking a WebView
 * frame when many visible tiles arrive at once. No new network operation. */
export function maakTegelWerkrij(){
 let tail:Promise<unknown>=Promise.resolve(),gesloten=false;
 return {async voer<T>(werk:()=>T,vervallen:()=>boolean,fallback:()=>T):Promise<T>{const run=tail.then(()=>gesloten||vervallen()?fallback():new Promise<void>(ok=>setTimeout(ok,0)).then(()=>gesloten||vervallen()?fallback():werk()));tail=run.catch(()=>{});return run;},stop(){gesloten=true;}};
}
const maakCanvas=(w:number,h:number)=>{const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;return canvas;};
function pixels(image:ImageryTypes):RawTile|null{try{const w=image.width,h=image.height;if(w!==256||h!==256)return null;const c=maakCanvas(w,h),ctx=c.getContext('2d',{willReadFrequently:true});if(!ctx)return null;ctx.drawImage(image,0,0,w,h);const data=ctx.getImageData(0,0,w,h).data;return {w,h,data};}catch{return null;}}
function beeld(raw:RawTile,transform?:KaartRasterLut):HTMLCanvasElement{const c=maakCanvas(raw.w,raw.h),ctx=c.getContext('2d');if(!ctx)throw Error('Kaartcanvas niet beschikbaar');const data=new Uint8ClampedArray(raw.data);if(transform)kleurTegel(data,transform);ctx.putImageData(new ImageData(data,raw.w,raw.h),0,0);return c;}
/** Wrap the *existing* provider's requestImage; keep Cesium throttling,
 * provider credits, request cancellation and HTTP cache/referrer untouched. */
export function kleurOsmProvider(provider:OpenStreetMapImageryProvider,cache:KaartRuweTegels,werkrij:ReturnType<typeof maakTegelWerkrij>,actueel:()=>boolean,transform?:KaartRasterLut,onFout:()=>void=()=>{},onTegel:()=>void=()=>{}):OpenStreetMapImageryProvider{
 const source=provider.requestImage.bind(provider);
 provider.requestImage=(x:number,y:number,level:number,request?:Request)=>{
  const key=`${level}/${x}/${y}`,raw=cache.get(key);
  if(raw){return werkrij.voer(()=>{const canvas=beeld(raw,transform);if(transform&&actueel())onTegel();return canvas;},()=>!actueel(),()=>beeld(raw));}
  const pending=source(x,y,level,request);if(!pending||!transform)return pending;
  return pending.then(image=>werkrij.voer(()=>{try{const raw=pixels(image);if(!raw){onFout();return image;}cache.set(key,raw);const canvas=beeld(raw,transform);if(actueel())onTegel();return canvas;}catch{onFout();return image;}},()=>!actueel(),()=>image));
 };
 return provider;
}
