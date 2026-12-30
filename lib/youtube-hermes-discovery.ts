export function schoonOntdekThema(v:unknown):string {
  if(typeof v!=="string")return "";const s=v.normalize("NFKC").trim().replace(/\s+/g," ");
  return s.length>=5&&s.length<=70&&/^[\p{L}\p{N}][\p{L}\p{N} +&'-]*$/u.test(s)&&s.split(" ").length>=2&&s.split(" ").length<=7?s.toLowerCase():"";
}
/** Use only an existing search slot, never increase the request count. */
export function ontdekQuerySlot(basis:string[],thema:unknown,max=5):string[]{
  const uit=basis.slice(0,max),query=schoonOntdekThema(thema);
  if(uit.length<2||!query||uit.some(q=>q.toLowerCase()===query))return uit;
  return [...uit.slice(0,-1),query];
}
export function valideerOntdekking(v:unknown,toegestaan:ReadonlySet<string>){
  if(!v||typeof v!=="object")return {ids:[],thema:""};const x=v as {ids?:unknown;thema?:unknown};
  return {ids:Array.isArray(x.ids)?[...new Set(x.ids.filter((id):id is string=>typeof id==="string"&&toegestaan.has(id)))].slice(0,3):[],thema:schoonOntdekThema(x.thema)};
}
/** Promote at most three existing results into the normal list without altering the first three or protected items. */
export function semantischeVolgorde<T extends {youtube?:string}>(basis:T[],ids:string[],beschermd:ReadonlySet<string>,verboden:ReadonlySet<string>):T[]{
  const uit=[...basis];let slot=4;
  for(const id of ids.slice(0,3)){
    if(beschermd.has(id)||verboden.has(id))continue;
    const index=uit.findIndex(a=>a.youtube===id);if(index<slot||index<0)continue;
    while(slot<index&&uit[slot]?.youtube&&beschermd.has(uit[slot].youtube!))slot++;
    if(slot>=index||slot>14)continue;const [item]=uit.splice(index,1);uit.splice(slot,0,item);slot+=4;
  }
  return uit;
}
