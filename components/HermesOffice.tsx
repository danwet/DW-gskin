// The Office canvas and management API belong exclusively to the Mac desktop.
// Vite substitutes HermesOfficeDesktop in the native build.
export type OfficeReview={status:'goedgekeurd'|'gecorrigeerd'|'te_herzien'|'blijvende_afwijking'|'niet_gecontroleerd'|'bron_niet_beschikbaar'|'specialist_niet_afgerond';feedback?:string|null;tijd:number;hergebruikt?:boolean};
export type OfficePending={count:number;since:number;context_expired:boolean};
export type OfficeAssignment={status:"geslaagd"|"mislukt"|"geannuleerd";tijd:number;kind:"opdracht"|"bronronde"|"memo"};
export type OfficeRegisteredAssignment={reference:string;status:"accepted"|"running"|"awaiting_confirmation"|"awaiting_daan"|"dispatched"|"confirmed"|"cancelled"|"failed"|"unknown";tijd:number;kind:string;quality_rejected?:boolean;pending_reason?:unknown;continuationDue?:number;continuationRole?:"onderzoek"|"sam"|"ontwerp"};
export type OfficePerson={role:'mail'|'betalingen'|'route'|'nieuws'|'onderzoek'|'ontwerp'|'schrijven'|'kwaliteit'|'sam';name:string;working:boolean;instruction?:string;task?:string|null;review?:OfficeReview|null;review_historical?:boolean;pending?:OfficePending|null;last_assignment?:OfficeAssignment|null;registered_assignment?:OfficeRegisteredAssignment|null;monitor?:{last_attempt:number;last_source:number;last_success?:number;source_fresh?:boolean;interval_minutes:number;specialist_finished?:boolean|null;manager_pending?:boolean|null;newsy_quality?:{total:number;eligible:number;rights_unconfirmed:number;attempted:number;full_retrieved:number;sam_accepted:number;pending:number;blocked_or_exhausted:number;last_verified_at?:number|null;queue_state?:"done"|"queued"|"waiting_model"|"retry_scheduled"}|null}|null};
export function HermesOffice(_props:{onSam:()=>void}){return <p>Het agentkantoor is beschikbaar in de Mac-app.</p>;}

export function HermesOfficeLog(_props:{onOpenAssignment?:(reference:string)=>void}){return <p>Het logboek is beschikbaar in de Mac-app.</p>;}

export function HermesAssignments(_props:{reference?:string}){return <p>Het opdrachtenregister is beschikbaar in de Mac-app.</p>;}
