"use client";
/** One local screen-lock read and one shared event listener for all desktop polls.
 * No network polling for screen state; browser/mobile keep their old cadence. */
let toestand:boolean|undefined,revision=0,started=false;
const listeners=new Set<(locked:boolean,previous:boolean|undefined)=>void>();
export const isMacDashboard=()=>typeof document!=="undefined"&&document.documentElement.hasAttribute("data-gskin-desktop");
function zet(locked:boolean){const previous=toestand;if(previous===locked)return;toestand=locked;listeners.forEach(f=>f(locked,previous));}
export function abonneerSchermLock(fn:(locked:boolean,previous:boolean|undefined)=>void){
  listeners.add(fn);
  if(!started){started=true;window.addEventListener("gskin:screen-lock",e=>{const v=(e as CustomEvent).detail;if(typeof v?.locked==="boolean"){revision++;zet(v.locked);}});const rev=revision;void fetch("/native/screen-lock",{cache:"no-store",signal:AbortSignal.timeout(3000)}).then(r=>r.ok?r.json():null).then(v=>{if(rev===revision&&typeof v?.locked==="boolean")zet(v.locked);}).catch(()=>{});}
  if(toestand!==undefined)fn(toestand,undefined);
  return()=>{listeners.delete(fn);};
}
export const BESPAAR_INTERVAL={agenda:300_000,inbox:900_000,taken:3_600_000,meta:900_000,weer:3_600_000} as const;
export type PollOpties={desktop?:boolean;normaal:number|null;vergrendeld:number|null;run:()=>void|Promise<unknown>;direct?:boolean;zicht?:boolean;focus?:boolean;alleenZichtbaar?:boolean};
export function startAchtergrondPoll(o:PollOpties){
  const desktop=o.desktop??isMacDashboard();let locked=desktop?(toestand??true):false;
  let stop=false,busy=false,timer:number|undefined,last=Date.now();let initialized=false;
  const interval=()=>locked?o.vergrendeld:o.normaal;
  const plan=()=>{window.clearTimeout(timer);const ms=interval();if(!stop&&ms!==null)timer=window.setTimeout(()=>void tick(),Math.max(100,ms-(Date.now()-last)));};
  const run=async(force=false)=>{if(stop||busy||(!force&&!!o.alleenZichtbaar&&document.visibilityState!=="visible"&&!locked))return;last=Date.now();busy=true;try{await o.run();}catch{}finally{busy=false;plan();}};
  const tick=()=>{if(stop)return;if(busy){timer=window.setTimeout(tick,1000);return;}if(o.alleenZichtbaar&&document.visibilityState!=="visible"&&!locked){last=Date.now();plan();return;}void run();};
  const refresh=()=>{if(locked||document.visibilityState!=="visible"||Date.now()-last<1000)return;void run(true);};
  const unsubscribe=desktop?abonneerSchermLock((next,previous)=>{const was=locked;locked=next;if(initialized&&was&&!next&&previous===true){if(!busy)void run(true);else plan();}else plan();}):()=>{};
  initialized=true;
  if(o.zicht)document.addEventListener("visibilitychange",refresh);if(o.focus)window.addEventListener("focus",refresh);
  if(o.direct!==false)void run();else plan();
  return()=>{stop=true;window.clearTimeout(timer);unsubscribe();document.removeEventListener("visibilitychange",refresh);window.removeEventListener("focus",refresh);};
}
