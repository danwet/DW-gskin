import type {OfficePerson} from "../components/HermesOffice";
export const officeTijd=(n:number|undefined)=>typeof n==="number"&&Number.isFinite(n)&&n>0?new Date(n*1000).toLocaleString("nl-NL",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",timeZone:"Europe/Amsterdam"}):null;
export function officeBron(p:OfficePerson){
 const m=p.monitor;if(!m)return [];
 const lines:string[]=[];
 const success=officeTijd(m.last_success),attempt=officeTijd(m.last_attempt),source=officeTijd(m.last_source);
 if(success)lines.push("Bronronde "+success);
 if(attempt&&(!success||m.last_attempt>(m.last_success??0)))lines.push("Laatste poging "+attempt);
 if(source)lines.push("Bronstand "+source+(m.source_fresh===true?" · actueel":m.source_fresh===false?" · niet actueel":""));
 else lines.push("Nog geen bevestigde bronstand");
 if(!attempt&&!source)lines.push("Wacht op eerste bronronde");
 return lines;
}
export function officeOpdracht(p:OfficePerson,pendingAvailable:boolean|undefined){
 if(pendingAvailable===true&&typeof p.pending?.count==="number"&&p.pending.count>0)return {label:"Wacht op Daan",detail:[officeTijd(p.pending.since),p.pending.context_expired?"Context verlopen":null].filter(Boolean).join(" · ")};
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
