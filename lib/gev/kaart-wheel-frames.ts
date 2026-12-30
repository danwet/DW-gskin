// The camera controller remains the sole gesture handler. Its wheel
// aggregator keeps only the last delta per frame, so briefly use the native
// display cadence to avoid dropped deltas and latency at the 30fps idle cap.
export const KAART_WHEEL_FRAME_TAIL_MS=350;
export function maakKaartWheelFrames(canvas:EventTarget,actief:()=>boolean,snel:(aan:boolean)=>void,render:()=>void){
 let timer:ReturnType<typeof setTimeout>|undefined,versneld=false,weg=false;
 const reset=()=>{clearTimeout(timer);timer=undefined;if(versneld){versneld=false;snel(false);}};
 const wheel=(event:Event)=>{
  const e=event as WheelEvent;
  if(weg||!actief()||!Number.isFinite(e.deltaY)||e.deltaY===0||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;
  if(!versneld){versneld=true;snel(true);}
  // No preventDefault, input replay or second movement calculation; this
  // merely requests that Cesium renders its own next camera update promptly.
  render();clearTimeout(timer);timer=setTimeout(reset,KAART_WHEEL_FRAME_TAIL_MS);
 };
 canvas.addEventListener('wheel',wheel,{passive:true});
 return {reset,stop(){weg=true;reset();canvas.removeEventListener('wheel',wheel);}};
}
