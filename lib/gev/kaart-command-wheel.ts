/** Command-scroll is an optional desktop map gesture, not a document-wide
 * zoom shortcut. Ordinary wheel and Ctrl-pinch still belong to MapLibre. */
const grens=(n:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,n));
export function commandKaartCamera(pitch:number,bearing:number,dx:number,dy:number){
 return {pitch:grens(pitch-grens(dy*.075,-14,14),0,60),bearing:((bearing+grens(dx*.12,-25,25)+540)%360)-180};
}
export function maakKaartCommandWheel(canvas:HTMLElement,actief:()=>boolean,pasToe:(dx:number,dy:number)=>void){
 let frame:number|undefined,x=0,y=0,weg=false;
 const reset=()=>{if(frame!==undefined)cancelAnimationFrame(frame);frame=undefined;x=0;y=0};
 const wheel=(e:WheelEvent)=>{
  if(weg||!actief()||!e.metaKey||e.ctrlKey||e.altKey||e.shiftKey||!Number.isFinite(e.deltaX)||!Number.isFinite(e.deltaY)||(!e.deltaX&&!e.deltaY))return;
  // Capture before the provider's own bubble wheel handler: no simultaneous
  // zoom or browser Command-wheel on this exact interactive canvas only.
  e.preventDefault();e.stopImmediatePropagation();
  const factor=e.deltaMode===1?16:e.deltaMode===2?Math.max(1,canvas.clientHeight):1;
  x+=grens(e.deltaX*factor,-180,180);y+=grens(e.deltaY*factor,-180,180);
  if(frame!==undefined)return;frame=requestAnimationFrame(()=>{frame=undefined;const dx=x,dy=y;x=0;y=0;if(!weg&&actief()&&(dx||dy))pasToe(dx,dy)});
 };
 canvas.addEventListener('wheel',wheel,{capture:true,passive:false});
 return {reset,stop(){weg=true;reset();canvas.removeEventListener('wheel',wheel,true)}};
}
