/** A single, session-only copy of the already-rendered map, never dashboard
 * pixels. The one live Cesium surface keeps loading behind this calm frame. */
export const RUSTBEELD_MAX=1280;
export function rustbeeldAfmeting(w:number,h:number):{width:number;height:number}|null{
 if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0)return null;
 const schaal=Math.min(1,RUSTBEELD_MAX/Math.max(w,h));return {width:Math.max(1,Math.round(w*schaal)),height:Math.max(1,Math.round(h*schaal))};
}
export function maakKaartRustbeeld(container:HTMLElement,host:HTMLElement){
 const frame=document.createElement('canvas');frame.className='focus-kaart-rustbeeld';frame.setAttribute('aria-hidden','true');frame.width=0;frame.height=0;container.append(frame);
 let sleutel='',heeft=false;
 const wacht=()=>{host.dataset.rustbeeldWacht='true';};
 const klaar=()=>{delete host.dataset.rustbeeldWacht;};
 const wis=()=>{heeft=false;sleutel='';delete host.dataset.rustbeeldGereed;frame.width=0;frame.height=0;};
 const bewaar=(bron:HTMLCanvasElement,id:string)=>{
  if(heeft&&id===sleutel)return true;
  const maten=rustbeeldAfmeting(bron.width,bron.height);if(!maten)return false;
  try{
   // Copy during Cesium postRender before its drawing buffer may be cleared.
   // A scratch frame prevents a failed/empty GPU copy erasing the last view.
   const kopie=document.createElement('canvas');kopie.width=maten.width;kopie.height=maten.height;const k=kopie.getContext('2d');if(!k)return false;
   k.drawImage(bron,0,0,kopie.width,kopie.height);
   try{const a=k.getImageData(Math.floor(kopie.width/2),Math.floor(kopie.height/2),1,1).data[3];if(!a)return false;}catch{/* A canvas with non-readable source imagery may still be drawn locally. */}
   frame.width=kopie.width;frame.height=kopie.height;const c=frame.getContext('2d');if(!c)return false;c.drawImage(kopie,0,0);kopie.width=0;kopie.height=0;
   heeft=true;sleutel=id;host.dataset.rustbeeldGereed='true';return true;
  }catch{return false;}
 };
 return {bewaar,wacht,klaar,wis,stop(){wis();klaar();frame.remove();}};
}
