/** Protect the real rendered startup frame during projection/resize gaps.
 * Nothing is persisted or fetched. A bounded local canvas holds only the last
 * actual map image, and is exposed only when the new frame is invalid. */
export function kaartFrameZichtbaar(data:Uint8ClampedArray):boolean{let n=0;for(let i=0;i<data.length;i+=4)if(data[i+3]>=128&&Math.max(data[i],data[i+1],data[i+2])>=18)n++;return n>=Math.ceil(data.length/4*.20);}
export function maakKaartStartFrame(container:HTMLElement,bron:HTMLCanvasElement){
 const hold=document.createElement('canvas'),probe=document.createElement('canvas');probe.width=16;probe.height=12;
 const ctx=hold.getContext('2d',{alpha:true}),sample=probe.getContext('2d',{willReadFrequently:true});
 let running=false,valid=false,ending=false,disposed=false;
 Object.assign(hold.style,{position:'absolute',inset:'0',width:'100%',height:'100%',zIndex:'1',pointerEvents:'none',display:'none',background:'var(--page,transparent)'});hold.setAttribute('aria-hidden','true');hold.dataset.kaartStartFrame='true';
 const verberg=()=>{hold.style.display='none';};const toon=()=>{if(valid&&running&&!disposed)hold.style.display='block';};
 const stop=()=>{running=false;ending=false;valid=false;verberg();hold.remove();hold.width=0;hold.height=0;};
 const start=()=>{if(disposed||!ctx||!sample)return;running=true;ending=false;if(!hold.parentNode)container.appendChild(hold);};
 const frame=()=>{if(!running||disposed||!ctx||!sample||!bron.width||!bron.height)return false;try{
   // The drawing buffer is read synchronously only from the renderer's actual
   // render callback, before the browser clears/swaps it. Central probe avoids
   // rejecting legitimate dark sky outside the globe.
   sample.clearRect(0,0,probe.width,probe.height);const sx=bron.width*.2,sy=bron.height*.2;sample.drawImage(bron,sx,sy,bron.width*.6,bron.height*.6,0,0,probe.width,probe.height);
   if(!kaartFrameZichtbaar(sample.getImageData(0,0,probe.width,probe.height).data)){toon();return false;}
   if(ending){stop();return true;}
   const factor=Math.min(1,1200/Math.max(bron.width,bron.height)),w=Math.max(1,Math.round(bron.width*factor)),h=Math.max(1,Math.round(bron.height*factor));if(hold.width!==w||hold.height!==h){hold.width=w;hold.height=h;}
   ctx.drawImage(bron,0,0,w,h);valid=true;verberg();return true;
 }catch{stop();return false;}};
 const einde=()=>{if(running)ending=true;};
 const destroy=()=>{stop();disposed=true;};
 return {start,frame,onderbreek:toon,einde,stop,destroy};
}
