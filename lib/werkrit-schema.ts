import {fysiekAdres,MAX_VOORAF,type ReisAfspraak} from './reis-bewaking';
export const WERKRIT_EVENT='gskin:werkrit-schema';
export const WERKDAGEN=[{dag:1,label:'Ma'},{dag:2,label:'Di'},{dag:3,label:'Wo'},{dag:4,label:'Do'},{dag:5,label:'Vr'}] as const;
export type WerkritSchema={adres:string;dagen:number[];aankomst:string};
const syncKey=(account:string)=>"gskin-werkrit-sync-v1:"+account.trim().toLowerCase();
const key=(account:string)=>'gskin-werkrit-v1:'+account.trim().toLowerCase();
const zone='Europe/Amsterdam';
export const leegWerkrit=():WerkritSchema=>({adres:'',dagen:[],aankomst:''});
export function valideerWerkrit(v:unknown):WerkritSchema|null{
 if(!v||typeof v!=='object')return null;const p=v as Partial<WerkritSchema>;
 const adres=typeof p.adres==='string'?fysiekAdres(p.adres):null;
 if(!adres||typeof p.aankomst!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(p.aankomst)||!Array.isArray(p.dagen)||!p.dagen.length||p.dagen.some(d=>!Number.isInteger(d)||d<1||d>5))return null;
 return {adres,dagen:[...new Set(p.dagen)].sort((a,b)=>a-b),aankomst:p.aankomst};
}
export function leesWerkrit(account:string):WerkritSchema|null{if(!account)return null;try{return valideerWerkrit(JSON.parse(localStorage.getItem(key(account))??'null'));}catch{return null;}}
export function werkritWachtOpMac(account:string):boolean{if(!account)return false;try{const v=localStorage.getItem(syncKey(account));return v==="pending"||(v!=="synced"&&!!leesWerkrit(account));}catch{return false;}}
export function bewaarWerkritMirror(account:string,schema:WerkritSchema|null,bevestigd:boolean){bewaarWerkrit(account,schema);localStorage.setItem(syncKey(account),bevestigd?"synced":"pending");}
export function bewaarWerkrit(account:string,schema:WerkritSchema|null){if(!account)throw Error('Geen Focus-account');if(schema){const v=valideerWerkrit(schema);if(!v)throw Error('Kies een geldig werkadres, werkdag(en) en aankomsttijd.');localStorage.setItem(key(account),JSON.stringify(v));}else localStorage.removeItem(key(account));window.dispatchEvent(new CustomEvent(WERKRIT_EVENT,{detail:{account}}));}
const format=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function delen(t:number){const p=format.formatToParts(t);const n=(type:string)=>Number(p.find(x=>x.type===type)?.value);return {y:n('year'),m:n('month'),d:n('day'),h:n('hour'),i:n('minute')};}
function dagKey(t:number){const p=delen(t);return `${p.y}-${String(p.m).padStart(2,'0')}-${String(p.d).padStart(2,'0')}`;}
// Convert the requested Amsterdam wall-clock time without assuming the Mac
// timezone or a fixed UTC offset. Weekday recurrence never assumes UTC dates.
function lokaleTijd(y:number,m:number,d:number,h:number,i:number){const doel=Date.UTC(y,m-1,d,h,i);let t=doel;for(let n=0;n<3;n++){const p=delen(t);t+=doel-Date.UTC(p.y,p.m-1,p.d,p.h,p.i);}const p=delen(t);return p.y===y&&p.m===m&&p.d===d&&p.h===h&&p.i===i?t:NaN;}
export function virtueleWerkrit(schema:WerkritSchema|null,nu:number):ReisAfspraak|null{
 const s=valideerWerkrit(schema);if(!s||!Number.isFinite(nu))return null;const p=delen(nu),[h,i]=s.aankomst.split(':').map(Number);
 for(let offset=0;offset<=1;offset++){const dag=new Date(Date.UTC(p.y,p.m-1,p.d+offset));if(!s.dagen.includes(dag.getUTCDay()))continue;
  const start=lokaleTijd(dag.getUTCFullYear(),dag.getUTCMonth()+1,dag.getUTCDate(),h,i);if(!Number.isFinite(start)||start<=nu||start>nu+MAX_VOORAF)continue;
  return {sleutel:JSON.stringify(['virtuele-werkrit',dagKey(start),s.aankomst,s.adres]),start,adres:s.adres,naam:'je werk',virtueel:true};
 }return null;
}
const normaliseer=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
/** Do not create two alerts for a commute and a real office appointment.
 * When both are upcoming on the same local day, use the earlier arrival. */
export function reizenMetWerkrit(agenda:ReisAfspraak[],schema:WerkritSchema|null,nu:number):ReisAfspraak[]{
 const werk=virtueleWerkrit(schema,nu);if(!werk)return agenda;
 const zelfde=agenda.filter(r=>dagKey(r.start)===dagKey(werk.start)&&normaliseer(r.adres)===normaliseer(werk.adres));
 if(zelfde.some(r=>r.start<=werk.start))return agenda;
 return [...agenda.filter(r=>!zelfde.includes(r)),werk].sort((a,b)=>a.start-b.start);
}
