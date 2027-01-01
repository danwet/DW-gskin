import type {OfficePerson} from "../components/HermesOffice";
import {geldigeOpdrachtReferentie,opdrachtStatus,opdrachtSoort,geldigeTeamVoortzetting} from "./opdrachten-register";
export const officeTijd=(n:number|undefined)=>typeof n==="number"&&Number.isFinite(n)&&n>0?new Date(n*1000).toLocaleString("nl-NL",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",timeZone:"Europe/Amsterdam"}):null;
export function officeAgentStatus(p:OfficePerson,active="Opdracht loopt"){
 if(p.working)return p.task||active;
 const q=p.role==="nieuws"?p.monitor?.newsy_quality:null;
 if(q&&Number.isSafeInteger(q.pending)&&q.pending>0){if(q.queue_state==="waiting_model")return "Bij team · wacht op model";if(q.queue_state==="retry_scheduled")return "Bij team · vervolg gepland";return "Bij team · in wachtrij";}
 return "In rust";
}
export function officeBron(p:OfficePerson,compact=false){
 const m=p.monitor;if(!m)return [];
 const lines:string[]=[];
 const success=officeTijd(m.last_success),attempt=officeTijd(m.last_attempt),source=officeTijd(m.last_source);
 if(success&&!compact)lines.push("Bronronde "+success);
 if(attempt&&(!success||m.last_attempt>(m.last_success??0)))lines.push("Laatste poging "+attempt);
 if(source){
  if(!compact)lines.push("Bronstand "+source+(m.source_fresh===true?" · actueel":m.source_fresh===false?" · niet actueel":""));
  else if(m.source_fresh===false)lines.push("Bron niet actueel");
 }else lines.push("Nog geen bevestigde bronstand");
 if(!attempt&&!source)lines.push("Wacht op eerste bronronde");
 const q=p.role==="nieuws"?m.newsy_quality:null;
 if(q&&[q.total,q.eligible,q.rights_unconfirmed,q.attempted,q.full_retrieved,q.sam_accepted,q.pending,q.blocked_or_exhausted].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=1200)&&q.eligible+q.rights_unconfirmed===q.total&&q.sam_accepted<=q.full_retrieved&&q.full_retrieved<=q.attempted&&q.attempted<=q.eligible&&q.sam_accepted+q.pending+q.blocked_or_exhausted===q.eligible){
  lines.push(`${q.sam_accepted}/${q.eligible} gecontroleerd · Quincy + Sam`);
  if(!compact){lines.push(`${q.eligible} artikelen met bevestigde leesrechten`);lines.push(`${q.full_retrieved} volledige teksten opgehaald · ${q.attempted} geprobeerd`);lines.push(`${q.rights_unconfirmed} alleen bronbericht · ${q.pending} in wachtrij · ${q.blocked_or_exhausted} geblokkeerd/uitgeput`);if(q.last_verified_at)lines.push("Laatste redactionele controle "+officeTijd(q.last_verified_at));}
 }
 return lines;
}
export function officeOpdracht(p:OfficePerson,pendingAvailable:boolean|undefined,registerAvailable:boolean|undefined){
 // Central owner-bound register is authoritative. Never turn unavailable
 // metadata into "no assignment"; legacy source/terminal records are fallback
 // only after a genuine successful register read finds no assignment.
 if(registerAvailable!==true)return {label:"Niet bevestigd",detail:"Opdrachtenregister niet beschikbaar"};
 const actual=p.registered_assignment;
 if(actual!==null&&actual!==undefined){
  if(!geldigeOpdrachtReferentie(actual.reference)||!Object.hasOwn(opdrachtStatus,actual.status)||!Object.hasOwn(opdrachtSoort,actual.kind)||!officeTijd(actual.tijd))return {label:"Niet bevestigd",detail:"Opdrachtstatus niet beschikbaar"};
  if(geldigeTeamVoortzetting(actual))return {label:"Bij team · vervolg gepland",detail:[actual.reference,"Vervolg "+officeTijd(actual.continuationDue)].join(" · ")};
  const label=actual.status==="failed"&&actual.quality_rejected===true?"Afgekeurd":actual.status==="awaiting_daan"&&actual.pending_reason==="cached_concept_ready"?"Concept gereed · memokeuze":actual.status==="awaiting_daan"&&actual.pending_reason==="cached_evidence_insufficient"?"Bewaarde bronnen onvoldoende":opdrachtStatus[actual.status];
  return {label,detail:[actual.reference,officeTijd(actual.tijd)].filter(Boolean).join(" · ")};
 }

 if(pendingAvailable===true&&typeof p.pending?.count==="number"&&p.pending.count>0)return {label:"Wacht op mij",detail:[officeTijd(p.pending.since),p.pending.context_expired?"Context verlopen":null].filter(Boolean).join(" · ")};
 if(p.working)return {label:"Bezig",detail:pendingAvailable===true?"":"Wachtstatus niet bevestigd"};
 const terminal=p.last_assignment;
 const labels={geslaagd:"Geslaagd",mislukt:"Mislukt",geannuleerd:"Geannuleerd"} as const;
 if(terminal&&Object.hasOwn(labels,terminal.status)&&officeTijd(terminal.tijd))return {label:labels[terminal.status],detail:[officeTijd(terminal.tijd),pendingAvailable!==true?"Wachtstatus niet bevestigd":null].filter(Boolean).join(" · ")};
 return {label:pendingAvailable===true?"Geen geregistreerde opdracht":"Niet bevestigd",detail:""};
}
export function officeReview(p:OfficePerson){
 const r=p.review;if(!r)return {label:"Nog geen Sam-controle",detail:""};
 const status={goedgekeurd:"Goedgekeurd",gecorrigeerd:"Gecorrigeerd",te_herzien:"Te herzien",blijvende_afwijking:"Vraagt aandacht",niet_gecontroleerd:"Niet afgerond",bron_niet_beschikbaar:"Bron niet beschikbaar",specialist_niet_afgerond:"Niet afgerond"}[r.status]||"Onbekend";
 return {label:p.review_historical===true?"Historische Sam-controle":"Sam-controle",detail:[officeTijd(r.tijd),status].filter(Boolean).join(" · ")};
}
