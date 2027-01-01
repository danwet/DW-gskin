export const opdrachtStatus={accepted:"Ontvangen",running:"Bezig",awaiting_confirmation:"Wacht op bevestiging",awaiting_daan:"Wacht op mij",dispatched:"Verzonden · wacht op bevestiging",confirmed:"Geslaagd",cancelled:"Geannuleerd",failed:"Mislukt",unknown:"Uitkomst niet bevestigd"} as const;
export const opdrachtBewijs={accepted:"Opdracht aangenomen",work_started:"Werk gestart",confirmation_required:"Bevestiging nodig",partial_result:"Gedeeltelijk resultaat",provider_dispatched:"Verzonden aan de uitvoerende dienst",provider_verified:"Uitvoering bevestigd door de dienst",product_delivered:"Memo en briefje bevestigd",feedback_delivered:"Terugkoppeling afgeleverd",user_accepted:"Door jou bevestigd",result_ready:"Werkpakket gereed",evidence_ready:"Bronbewijs gereed voor schrijver",bounded_result:"Best onderbouwde resultaat geleverd",authorized_fallback:"Werkfase niet geslaagd · terugval toegestaan",user_cancelled:"Door jou geannuleerd",work_failed:"Werkfase mislukt",interrupted:"Onderbroken",receipt_unknown:"Ontvangst niet bevestigd",research_retry:"Onderzoek opnieuw gestart",prewrite_retry:"Hervatting vóór verzending"} as const;
export const opdrachtRol={sam:"Sam",mail:"Mail",betalingen:"Betalingen",route:"Verkeer",nieuws:"Nieuws",onderzoek:"Onderzoek",ontwerp:"Ontwerp",schrijven:"Schrijver",kwaliteit:"Kwaliteitscontrole"} as const;
export const opdrachtSoort={research:"Onderzoek",agenda:"Agenda",task:"Taak",memo:"Memo",map:"Kaart",route:"Route",other:"Opdracht",design:"Ontwerp",write:"Schrijven",quality:"Kwaliteitscontrole",save:"Opslaan",return:"Terugkoppeling"} as const;
export const opdrachtGate={plan:"Plan en afbakening",midpoint:"Tussentijdse controle",final:"Eindcontrole"} as const;
export const opdrachtGateBewijs={scope_agreed:"Afbakening bevestigd",handoff_verified:"Overdracht geverifieerd",packages_verified:"Werkpakketten geverifieerd",product_with_limits:"Product geleverd met beperkingen",user_accepted:"Door jou aanvaard"} as const;
export type OpdrachtGate={stage:keyof typeof opdrachtGate;tijd:number;evidence:keyof typeof opdrachtGateBewijs;packages:string[];members:(keyof typeof opdrachtRol)[]};
export const onderzoekFase={searching:"Bronnen zoeken",reading:"Bronnen lezen",evaluating:"Bronnen beoordelen",completed:"Onderzoeksresultaat gereed",partial:"Gedeeltelijk resultaat"} as const;
export type OnderzoekVoortgang={phase:keyof typeof onderzoekFase;batches:number;candidates:number;inspected:number;updated:number};
export type OnderzoekStatus={progress:OnderzoekVoortgang|null;result_available:boolean;result_partial:boolean|null;result_updated:number|null};
export const kwaliteitBezwaar={titel_afwijkend:"Quincy meldde een afwijkende titel.",bron_onvoldoende:"Quincy vond de bronverantwoording onvoldoende.",model_niet_beschikbaar:"De onafhankelijke modelcontrole was niet beschikbaar.",controle_te_omvangrijk:"De onafhankelijke controle viel buiten de beschikbare omvang."} as const;
export type KwaliteitsBesluit={reason:"quality_scope_disagreement"|"quality_unavailable";objections:(keyof typeof kwaliteitBezwaar)[];provider_verified:boolean;postit_delivered:boolean};
function leesKwaliteitsBesluit(v:unknown):KwaliteitsBesluit|null{
 if(!v||typeof v!=="object")return null;
 const q=v as KwaliteitsBesluit;
 if(!["quality_scope_disagreement","quality_unavailable"].includes(q.reason)||!Array.isArray(q.objections)||q.objections.length>2||new Set(q.objections).size!==q.objections.length||q.objections.some(c=>!key(kwaliteitBezwaar,c)||(q.reason==="quality_scope_disagreement"?!["titel_afwijkend","bron_onvoldoende"].includes(c):!["model_niet_beschikbaar","controle_te_omvangrijk"].includes(c)))||typeof q.provider_verified!=="boolean"||typeof q.postit_delivered!=="boolean")return null;
 return {reason:q.reason,objections:[...q.objections],provider_verified:q.provider_verified,postit_delivered:q.postit_delivered};
}
export function opdrachtKwaliteitsToelichting(r:Opdracht):{bezwaren:string[];besluit:string;bewijs:string}|null{
 const q=r.quality_decision;
 if(r.role!=="kwaliteit"||r.evidence!=="authorized_fallback")return null;
 if(!q)return {bezwaren:["De specifieke bezwaren zijn voor dit werkpakket niet vastgelegd."],besluit:"Een terugval is toegestaan; de specifieke motivering is niet vastgelegd.",bewijs:"Geen onafhankelijke goedkeuring geregistreerd."};
 return {bezwaren:q.objections.length?q.objections.map(c=>kwaliteitBezwaar[c]):[q.reason==="quality_scope_disagreement"?"Quincy had bezwaar tegen de bestaande titel en/of bron, buiten de vormgevingsscope. De exacte combinatie is niet afzonderlijk aan dit oudere werkpakket gekoppeld.":"De onafhankelijke controle was niet beschikbaar of te omvangrijk; de exacte oorzaak is niet afzonderlijk opgeslagen."],besluit:q.reason==="quality_scope_disagreement"?"Sam heeft de bezwaren terzijde gelegd omdat dit een vormgevingsherziening was: de bestaande titel, subtitel, datum, bronnen en feiten zijn exact behouden. Eventuele gevraagde inleiding en foto en hun bronvermelding zijn gevalideerd; de nieuwe opmaak is gecontroleerd.":"Sam heeft de oorspronkelijke titel, subtitel, datum, bronnen en feiten en eventuele gevraagde inleiding, foto en bronvermelding en de geldige nieuwe opmaak gecontroleerd, ondanks de beperkte onafhankelijke controle.",bewijs:q.provider_verified&&q.postit_delivered?"De opgeslagen documentversie en het briefje zijn bevestigd. Quincy heeft geen onafhankelijke goedkeuring gegeven.":q.provider_verified?"De opgeslagen documentversie is bevestigd; het briefje nog niet. Quincy heeft geen onafhankelijke goedkeuring gegeven.":"De uiteindelijke opslag is nog niet bevestigd. Quincy heeft geen onafhankelijke goedkeuring gegeven."};
}
export type Opdracht={id:string;reference:string;parent:string|null;role:keyof typeof opdrachtRol;origin:"native"|"remote";kind:keyof typeof opdrachtSoort;instruction:string;status:keyof typeof opdrachtStatus;evidence:keyof typeof opdrachtBewijs;created:number;updated:number;quality_decision?:KwaliteitsBesluit|null;quality_rejected?:boolean;can_cancel?:boolean;can_prepare_memo?:boolean;can_retry?:boolean;can_resume_prewrite_memo?:boolean;can_repair_cached_memo?:boolean;can_targeted_comparison?:boolean;can_targeted_discovery?:boolean;can_official_hint?:boolean;can_official_hint_resume?:boolean;can_cached_synthesis?:boolean;can_preview_cached_evidence?:boolean;can_comparison_pages?:boolean;can_authoring_evidence?:boolean;can_renew_authoring_product?:boolean;can_preview_authoring_checkpoint?:boolean;authoring_ready?:boolean;cached_repair_required?:boolean;can_redesign?:boolean;can_rebase_current?:boolean;can_start_continuation?:boolean;decisionQuestion?:string|null;pending_reason?:unknown;operation_phase?:unknown;delivery?:{postit_delivered?:boolean;provider_verified?:boolean;with_limits?:boolean}|null;agent_name?:string;continuationDue?:number;continuationRole?:"onderzoek"|"sam"|"ontwerp";research_status?:OnderzoekStatus|null;retry_of?:string|null;historical_attempt?:boolean;required_gates?:(keyof typeof opdrachtGate)[];gates?:OpdrachtGate[]};
export const geldigeOpdrachtReferentie=(v:unknown):v is string=>typeof v==="string"&&/^[0-9]{4}-[0-9]{4,12}(?:\.[0-9]{2})?$/.test(v);
const id=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
const key=<T extends object>(o:T,v:unknown):v is keyof T=>typeof v==="string"&&Object.hasOwn(o,v);
const tijd=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0&&v<1e11;
function geldigeGates(r:Opdracht){
 if(r.required_gates===undefined&&r.gates===undefined)return true;
 const required=r.required_gates,gates=r.gates;
 if(!Array.isArray(required)||required.length>3||!required.every(x=>key(opdrachtGate,x))||new Set(required).size!==required.length||!Array.isArray(gates)||gates.length>3)return false;
 return new Set(gates.map(g=>g?.stage)).size===gates.length&&gates.every(g=>g&&key(opdrachtGate,g.stage)&&tijd(g.tijd)&&key(opdrachtGateBewijs,g.evidence)&&Array.isArray(g.packages)&&g.packages.length<=99&&g.packages.every(geldigeOpdrachtReferentie)&&Array.isArray(g.members)&&g.members.length<=9&&g.members.every(m=>key(opdrachtRol,m)));
}
// Optional progress is display-only, never proof of delivery or permission
// to cancel. A malformed extension cannot hide an otherwise valid root.
export function leesOnderzoekStatus(v:unknown):OnderzoekStatus|null{
 if(!v||typeof v!=="object")return null;
 const s=v as OnderzoekStatus;
 if(typeof s.result_available!=="boolean"||(s.result_available?(typeof s.result_partial!=="boolean"||!tijd(s.result_updated)):(s.result_partial!==null||s.result_updated!==null)))return null;
 const p=s.progress;
 if(p!==null&&(!p||!key(onderzoekFase,p.phase)||!Number.isInteger(p.batches)||p.batches<0||p.batches>24||!Number.isInteger(p.candidates)||p.candidates<0||p.candidates>240||!Number.isInteger(p.inspected)||p.inspected<0||p.inspected>p.candidates||!tijd(p.updated)))return null;
 return {progress:p?{phase:p.phase,batches:p.batches,candidates:p.candidates,inspected:p.inspected,updated:p.updated}:null,result_available:s.result_available,result_partial:s.result_partial,result_updated:s.result_updated};
}
function geldigeOpdracht(v:unknown):v is Opdracht{
 if(!v||typeof v!=="object")return false;
 const r=v as Opdracht;
 return id(r.id)&&geldigeOpdrachtReferentie(r.reference)&&(r.parent===null?!r.reference.includes("."):id(r.parent)&&r.parent!==r.id&&r.reference.includes("."))&&key(opdrachtRol,r.role)&&(r.origin==="native"||r.origin==="remote")&&key(opdrachtSoort,r.kind)&&typeof r.instruction==="string"&&r.instruction.trim().length>0&&Array.from(r.instruction).length<=500&&key(opdrachtStatus,r.status)&&key(opdrachtBewijs,r.evidence)&&tijd(r.created)&&tijd(r.updated)&&r.updated>=r.created&&(r.can_cancel===undefined||typeof r.can_cancel==="boolean")&&geldigeGates(r);
}
function projecteer(r:Opdracht):Opdracht {
 return {id:r.id,reference:r.reference,parent:r.parent,role:r.role,origin:r.origin,kind:r.kind,instruction:r.instruction,status:r.status,evidence:r.evidence,created:r.created,updated:r.updated,
  quality_decision:r.role==="kwaliteit"&&r.evidence==="authorized_fallback"?leesKwaliteitsBesluit(r.quality_decision):null,quality_rejected:r.status==="failed"&&r.quality_rejected===true,can_cancel:r.can_cancel===true,can_prepare_memo:r.can_prepare_memo===true,can_retry:r.can_retry===true,can_resume_prewrite_memo:r.can_resume_prewrite_memo===true,can_repair_cached_memo:r.can_repair_cached_memo===true,can_targeted_comparison:r.can_targeted_comparison===true,can_targeted_discovery:r.can_targeted_discovery===true,can_official_hint:r.can_official_hint===true,can_official_hint_resume:r.can_official_hint_resume===true,can_cached_synthesis:r.can_cached_synthesis===true,can_preview_cached_evidence:r.can_preview_cached_evidence===true,can_comparison_pages:r.can_comparison_pages===true,can_authoring_evidence:r.can_authoring_evidence===true,can_renew_authoring_product:r.can_renew_authoring_product===true,can_preview_authoring_checkpoint:r.can_preview_authoring_checkpoint===true,authoring_ready:r.authoring_ready===true,cached_repair_required:r.cached_repair_required===true,can_redesign:r.can_redesign===true,can_rebase_current:r.can_rebase_current===true,can_start_continuation:r.can_start_continuation===true,decisionQuestion:r.parent===null&&r.status==="awaiting_daan"&&typeof r.decisionQuestion==="string"&&r.decisionQuestion.trim().length>0&&Array.from(r.decisionQuestion).length<=600&&!/[\u0000-\u001f\u007f]/.test(r.decisionQuestion)?r.decisionQuestion.trim():null,pending_reason:typeof r.pending_reason==="string"&&["team_continues","awaiting_entity_choice","awaiting_output_choice","awaiting_qa","awaiting_evidence","ready_product","unknown_write","cached_concept_ready","cached_evidence_insufficient"].includes(r.pending_reason)?r.pending_reason:null,operation_phase:r.operation_phase==="verified"?"verified":undefined,delivery:r.delivery?.postit_delivered===true&&r.delivery?.provider_verified===true?{postit_delivered:true,provider_verified:true,with_limits:r.delivery.with_limits===true}:null,continuationDue:geldigeTeamVoortzetting(r)?r.continuationDue:undefined,continuationRole:geldigeTeamVoortzetting(r)?r.continuationRole:undefined,agent_name:typeof r.agent_name==="string"&&r.agent_name.trim()&&Array.from(r.agent_name).length<=40&&!/[\u0000-\u001f\u007f]/.test(r.agent_name)?r.agent_name.trim():undefined,research_status:leesOnderzoekStatus(r.research_status),retry_of:id(r.retry_of)?r.retry_of:null,historical_attempt:r.historical_attempt===true,
  required_gates:r.required_gates??[],gates:(r.gates??[]).map(g=>({stage:g.stage,tijd:g.tijd,evidence:g.evidence,packages:[...g.packages],members:[...g.members]}))};
}
/** A malformed historical row must not conceal unrelated exact valid roots.
 * Never choose between duplicate IDs/references or invent a missing parent. */
export function leesOpdrachtenWeergave(v:unknown):{rows:Opdracht[];invalidCount:number;omittedGroups:number}|null{
 if(!v||typeof v!=="object")return null;
 const x=v as {available?:unknown;assignments?:unknown;omitted_groups?:unknown};
 if(x.available!==true||!Array.isArray(x.assignments)||x.assignments.length>200)return null;
 const ids=new Map<string,number>(),refs=new Map<string,number>();
 for(const xrow of x.assignments){if(xrow&&typeof xrow==="object"){const r=xrow as Partial<Opdracht>;if(id(r.id))ids.set(r.id,(ids.get(r.id)??0)+1);if(geldigeOpdrachtReferentie(r.reference))refs.set(r.reference,(refs.get(r.reference)??0)+1);}}
 const candidates=x.assignments.filter(geldigeOpdracht).filter(r=>ids.get(r.id)===1&&refs.get(r.reference)===1).map(projecteer),byId=new Map(candidates.map(r=>[r.id,r]));
 const rows=candidates.filter(r=>{const p=r.parent?byId.get(r.parent):undefined;return !p||(p.parent===null&&p.origin===r.origin&&r.reference.startsWith(p.reference+"."));});
 return {rows,invalidCount:x.assignments.length-rows.length,omittedGroups:typeof x.omitted_groups==="number"&&Number.isInteger(x.omitted_groups)&&x.omitted_groups>=0&&x.omitted_groups<=1024?x.omitted_groups:0};
}
export function leesOpdrachten(v:unknown):Opdracht[]|null{const data=leesOpdrachtenWeergave(v);return data&&data.invalidCount===0?data.rows:null;}
export const opdrachtRegisterProbleem={owner_or_lock:"Focus is niet aangemeld of de Mac is vergrendeld.",file_unavailable:"Het lokale registerbestand is niet beschikbaar.",key_missing:"De bestaande sleutel van het opdrachtenregister is niet gevonden. Er wordt geen nieuwe sleutel aangemaakt.",key_locked_or_denied:"De Mac-sleutelhanger geeft geen toegang tot de bestaande registersleutel.",authentication_failed:"Het bestaande register kon niet veilig worden ontsleuteld. Er wordt niets overschreven.",parse_failed:"Het bestaande register is onleesbaar. Er wordt niets gewijzigd.",changed_context:"De aangemelde Focus-sessie is gewijzigd. Vernieuw de lijst.",register_busy:"Het register is tijdelijk bezet. Probeer opnieuw."} as const;
export type OpdrachtRegisterProbleem=keyof typeof opdrachtRegisterProbleem;
export function leesRegisterProbleem(v:unknown):OpdrachtRegisterProbleem|null{if(!v||typeof v!=="object")return null;const p=v as {available?:unknown;reason?:unknown};return p.available===false&&key(opdrachtRegisterProbleem,p.reason)?p.reason:null;}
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

/** Availability is server-projected; never reconstruct a memo from historical metadata. */
export function opdrachtKanMemoMaken(r:Opdracht){return r.parent===null&&r.origin==="native"&&r.kind==="research"&&r.status==="awaiting_daan"&&(r.can_prepare_memo===true||r.can_authoring_evidence===true)&&!geldigeTeamVoortzetting(r)&&geldigeOpdrachtReferentie(r.reference);}
export function memoTransportTimeoutMs(authoringRemaining:unknown):number{return typeof authoringRemaining==="number"&&Number.isInteger(authoringRemaining)&&authoringRemaining>0&&authoringRemaining<=3600?authoringRemaining*1000:900000;}
export function opdrachtMemoVoorbereid(v:unknown,root:string):{noteToken:string;assignmentId:string;partial:boolean;authoringRemaining?:number}|null{if(!v||typeof v!=="object")return null;const p=v as {beschikbaar?:unknown;status?:unknown;noteToken?:unknown;assignmentId?:unknown;partial?:unknown;authoringRemaining?:unknown};return p.beschikbaar===true&&p.status==="voorbereid"&&id(p.noteToken)&&id(p.assignmentId)&&p.assignmentId===root&&typeof p.partial==="boolean"?{noteToken:p.noteToken,assignmentId:p.assignmentId,partial:p.partial,...(typeof p.authoringRemaining==="number"&&Number.isInteger(p.authoringRemaining)&&p.authoringRemaining>0&&p.authoringRemaining<=3600?{authoringRemaining:p.authoringRemaining}:{})}:null;}

/** A retry is offered exclusively by the current authenticated register snapshot. */
export function opdrachtKanOpnieuwAanbieden(r:Opdracht){return r.parent===null&&r.origin==="native"&&r.kind==="research"&&(r.status==="awaiting_daan"||r.status==="failed")&&r.can_retry===true&&!geldigeTeamVoortzetting(r)&&r.can_prepare_memo!==true&&geldigeOpdrachtReferentie(r.reference)&&!r.reference.includes(".")&&r.historical_attempt!==true;}
export function opdrachtKanHervattenHuidigeMemo(r:Opdracht){return r.parent===null&&r.origin==="native"&&r.kind==="research"&&(r.status==="awaiting_daan"||r.status==="failed")&&r.can_rebase_current===true&&!geldigeTeamVoortzetting(r)&&r.can_prepare_memo!==true&&geldigeOpdrachtReferentie(r.reference)&&!r.reference.includes(".")&&r.historical_attempt!==true;}
export function opdrachtKanVervolgNuStarten(r:Opdracht){return r.parent===null&&r.origin==="native"&&r.kind==="research"&&r.can_start_continuation===true&&geldigeTeamVoortzetting(r)&&r.continuationRole==="onderzoek"&&geldigeOpdrachtReferentie(r.reference)&&!r.reference.includes(".")&&r.historical_attempt!==true;}
export function opdrachtHervattenHuidigeMemoBevestigd(data:unknown,reference:string){if(!data||typeof data!=="object")return false;const d=data as {ok?:unknown;reference?:unknown;status?:unknown};return d.ok===true&&d.reference===reference&&d.status==="queued";}
export function opdrachtOpnieuwBevestigd(data:unknown,reference:string){if(!data||typeof data!=="object")return false;const d=data as {ok?:unknown;status?:unknown;reference?:unknown};return d.ok===true&&d.status==="running"&&d.reference===reference;}

export const opdrachtAgentNaam=(r:Opdracht)=>r.agent_name||opdrachtRol[r.role];
export const opdrachtAfgerond=(r:Opdracht)=>["confirmed","cancelled","failed"].includes(r.status);
export const korteOpdrachtReferentie=(r:Opdracht)=>r.reference.slice(5);
export function opdrachtZoekMatch(r:Opdracht,query:string){const hay=[r.reference,r.instruction,opdrachtAgentNaam(r),opdrachtRol[r.role],opdrachtSoort[r.kind],opdrachtStatusLabel(r)].join(" ").toLocaleLowerCase("nl-NL");return query.trim().toLocaleLowerCase("nl-NL").split(/\s+/).every(word=>hay.includes(word));}

export function geldigeTeamVoortzetting(r:{status:string;continuationDue?:unknown;continuationRole?:unknown}):boolean{return r.status==="awaiting_daan"&&tijd(r.continuationDue)&&(r.continuationRole==="onderzoek"||r.continuationRole==="sam"||r.continuationRole==="ontwerp");}
export function opdrachtBesluitVraag(r:Opdracht):string|null{return r.parent===null&&r.status==="awaiting_daan"&&!geldigeTeamVoortzetting(r)&&typeof r.decisionQuestion==="string"&&r.decisionQuestion.trim()?r.decisionQuestion:null;}
export function opdrachtStatusLabel(r:Opdracht):string{
 if(geldigeTeamVoortzetting(r))return "Bij team · vervolg gepland";
 if(r.status==="failed"&&r.quality_rejected===true)return "Afgekeurd";
 if(r.status==="confirmed"&&r.delivery?.with_limits===true)return "Opgeleverd met beperkingen";
 if(r.status==="awaiting_daan"){
  if(opdrachtBesluitVraag(r))return "Wacht op mij";
  if(r.pending_reason==="unknown_write")return "Opslag niet bevestigd";
  if(r.pending_reason==="ready_product")return "Bij team · resultaat gereed";
  if(r.pending_reason==="authoring_evidence_ready"||r.authoring_ready===true)return "Bronbewijs gereed · auteursfase";if(r.pending_reason==="cached_concept_ready")return "Concept gereed · memokeuze";
  if(r.pending_reason==="cached_evidence_insufficient")return "Bewaarde bronnen onvoldoende";
  if(r.pending_reason==="awaiting_evidence"||r.pending_reason==="awaiting_qa"||r.pending_reason==="team_continues")return "Bij team · vervolg";
  return r.parent?"Vervolg wacht":"Vervolg niet bevestigd";
 }
 return opdrachtStatus[r.status];
}

export const VORMGEVING_HERZIEN_SCOPE="Geef Desi vrijheid voor een nieuwe vormgeving. Behoud de bestaande inhoud, bronnen en datum.";
export function opdrachtKanVormgevingHerzien(r:Opdracht){return r.parent===null&&r.origin==="native"&&r.status==="confirmed"&&r.can_redesign===true&&r.operation_phase==="verified"&&r.delivery?.provider_verified===true&&r.delivery?.postit_delivered===true&&geldigeOpdrachtReferentie(r.reference)&&!r.reference.includes(".")&&r.historical_attempt!==true;}
export function opdrachtVormgevingBevestigd(v:unknown,original:string):string|null{if(!v||typeof v!=="object")return null;const p=v as {status?:unknown;reference?:unknown;originalReference?:unknown};return p.status==="running"&&p.originalReference===original&&geldigeOpdrachtReferentie(p.reference)&&!p.reference.includes(".")&&p.reference!==original?p.reference:null;}
