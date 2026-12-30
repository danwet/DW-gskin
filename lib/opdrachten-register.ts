export const opdrachtStatus={accepted:"Ontvangen",running:"Bezig",awaiting_confirmation:"Wacht op bevestiging",awaiting_daan:"Wacht op mij",dispatched:"Verzonden · wacht op bevestiging",confirmed:"Geslaagd",cancelled:"Geannuleerd",failed:"Mislukt",unknown:"Uitkomst niet bevestigd"} as const;
export const opdrachtBewijs={accepted:"Opdracht aangenomen",work_started:"Werk gestart",confirmation_required:"Bevestiging nodig",partial_result:"Gedeeltelijk resultaat",provider_dispatched:"Verzonden aan de uitvoerende dienst",provider_verified:"Uitvoering bevestigd door de dienst",feedback_delivered:"Terugkoppeling afgeleverd",user_accepted:"Door jou bevestigd",result_ready:"Werkpakket gereed",user_cancelled:"Door jou geannuleerd",work_failed:"Werkfase mislukt",interrupted:"Onderbroken",receipt_unknown:"Ontvangst niet bevestigd"} as const;
export const opdrachtRol={sam:"Sam",mail:"Mail",betalingen:"Betalingen",route:"Verkeer",nieuws:"Nieuws",onderzoek:"Onderzoek",ontwerp:"Ontwerp",schrijven:"Schrijver",kwaliteit:"Kwaliteitscontrole"} as const;
export const opdrachtSoort={research:"Onderzoek",agenda:"Agenda",task:"Taak",memo:"Memo",map:"Kaart",route:"Route",other:"Opdracht",design:"Ontwerp",write:"Schrijven",quality:"Kwaliteitscontrole",save:"Opslaan",return:"Terugkoppeling"} as const;
export const opdrachtGate={plan:"Plan en afbakening",midpoint:"Tussentijdse controle",final:"Eindcontrole"} as const;
export const opdrachtGateBewijs={scope_agreed:"Afbakening bevestigd",handoff_verified:"Overdracht geverifieerd",packages_verified:"Werkpakketten geverifieerd"} as const;
export type OpdrachtGate={stage:keyof typeof opdrachtGate;tijd:number;evidence:keyof typeof opdrachtGateBewijs;packages:string[];members:(keyof typeof opdrachtRol)[]};
export type Opdracht={id:string;reference:string;parent:string|null;role:keyof typeof opdrachtRol;origin:"native"|"remote";kind:keyof typeof opdrachtSoort;instruction:string;status:keyof typeof opdrachtStatus;evidence:keyof typeof opdrachtBewijs;created:number;updated:number;can_cancel?:boolean;required_gates?:(keyof typeof opdrachtGate)[];gates?:OpdrachtGate[]};
export const geldigeOpdrachtReferentie=(v:unknown):v is string=>typeof v==="string"&&/^[0-9]{4}-[0-9]{4,12}(?:\.[0-9]{2})?$/.test(v);
const id=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
const key=<T extends object>(o:T,v:unknown):v is keyof T=>typeof v==="string"&&Object.hasOwn(o,v);
const tijd=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0&&v<1e11;
function geldigeGates(r:Opdracht){
 if(r.required_gates===undefined&&r.gates===undefined)return true;
 const required=r.required_gates,gates=r.gates;
 if(!Array.isArray(required)||required.length>3||!required.every(x=>key(opdrachtGate,x))||new Set(required).size!==required.length||!Array.isArray(gates)||gates.length>3)return false;
 return new Set(gates.map(g=>g?.stage)).size===gates.length&&gates.every(g=>g&&key(opdrachtGate,g.stage)&&required.includes(g.stage)&&tijd(g.tijd)&&key(opdrachtGateBewijs,g.evidence)&&Array.isArray(g.packages)&&g.packages.length<=99&&g.packages.every(geldigeOpdrachtReferentie)&&Array.isArray(g.members)&&g.members.length<=9&&g.members.every(m=>key(opdrachtRol,m)));
}
function geldigeOpdracht(v:unknown):v is Opdracht{
 if(!v||typeof v!=="object")return false;
 const r=v as Opdracht;
 return id(r.id)&&geldigeOpdrachtReferentie(r.reference)&&(r.parent===null?!r.reference.includes("."):id(r.parent)&&r.parent!==r.id&&r.reference.includes("."))&&key(opdrachtRol,r.role)&&(r.origin==="native"||r.origin==="remote")&&key(opdrachtSoort,r.kind)&&typeof r.instruction==="string"&&r.instruction.trim().length>0&&Array.from(r.instruction).length<=500&&key(opdrachtStatus,r.status)&&key(opdrachtBewijs,r.evidence)&&tijd(r.created)&&tijd(r.updated)&&r.updated>=r.created&&(r.can_cancel===undefined||typeof r.can_cancel==="boolean")&&geldigeGates(r);
}
export function leesOpdrachten(v:unknown):Opdracht[]|null{
 if(!v||typeof v!=="object")return null;
 const x=v as {available?:unknown;assignments?:unknown};
 if(x.available!==true||!Array.isArray(x.assignments)||x.assignments.length>200||!x.assignments.every(geldigeOpdracht))return null;
 const rows=x.assignments as Opdracht[],byId=new Map(rows.map(r=>[r.id,r]));
 if(byId.size!==rows.length||new Set(rows.map(r=>r.reference)).size!==rows.length)return null;
 if(rows.some(r=>{const p=r.parent?byId.get(r.parent):undefined;return !!p&&(p.parent!==null||p.origin!==r.origin||!r.reference.startsWith(p.reference+"."));}))return null;
 return rows;
}
/** Snapshot is bounded; do not invent a missing root for an orphaned child. */
export function groepeerOpdrachten(rows:readonly Opdracht[]){
 const roots=rows.filter(r=>r.parent===null).sort((a,b)=>b.created-a.created||b.reference.localeCompare(a.reference));
 const rootIds=new Set(roots.map(r=>r.id));
 return {groepen:roots.map(root=>({root,children:rows.filter(r=>r.parent===root.id).sort((a,b)=>a.reference.localeCompare(b.reference))})),los:rows.filter(r=>r.parent!==null&&!rootIds.has(r.parent))};
}

export function opdrachtControleMomenten(r:Opdracht){return (r.required_gates??[]).map(stage=>({stage,label:opdrachtGate[stage],bevestigd:r.gates?.find(g=>g.stage===stage)??null}));}

/** Only backend-confirmed safe waiting roots are offered this action. */
export function opdrachtKanAfsluiten(r:Opdracht){return r.parent===null&&r.can_cancel===true&&r.status==="awaiting_daan"&&geldigeOpdrachtReferentie(r.reference);}
export function opdrachtAfsluitenBevestigd(data:unknown,reference:string){if(!data||typeof data!=="object")return false;const d=data as {ok?:unknown;status?:unknown;references?:unknown};return d.ok===true&&d.status==="cancelled"&&Array.isArray(d.references)&&d.references.length===1&&d.references[0]===reference;}
