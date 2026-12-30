// The Office canvas and management API belong exclusively to the Mac desktop.
// Vite substitutes HermesOfficeDesktop in the native build.
export type OfficeReview={status:'goedgekeurd'|'gecorrigeerd'|'te_herzien'|'blijvende_afwijking'|'niet_gecontroleerd'|'bron_niet_beschikbaar'|'specialist_niet_afgerond';feedback?:string|null;tijd:number;hergebruikt?:boolean};
export type OfficePerson={role:'mail'|'betalingen'|'route'|'nieuws'|'onderzoek'|'ontwerp'|'sam';name:string;working:boolean;instruction?:string;task?:string|null;review?:OfficeReview|null;monitor?:{last_attempt:number;last_source:number;interval_minutes:number;specialist_finished?:boolean|null;manager_pending?:boolean|null}|null};
export function HermesOffice(_props:{onSam:()=>void}){return <p>Het agentkantoor is beschikbaar in de Mac-app.</p>;}

export function HermesOfficeLog(){return <p>Het logboek is beschikbaar in de Mac-app.</p>;}
