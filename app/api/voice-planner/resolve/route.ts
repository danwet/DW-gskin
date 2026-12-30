import { sessionUser, unauthorized } from "@/lib/api-auth";
import { calendarAccess, listWritableCalendars } from "@/lib/calendar";
import { zonedTimeToUtc } from "@/lib/calendar-events";
import { listTasks } from "@/lib/tasks/store";
export const dynamic = "force-dynamic";
const TZ="Europe/Amsterdam";
const norm=(s:unknown)=>typeof s==="string"?s.trim().toLocaleLowerCase("nl-NL"):"";
const fail=(error:string,status=409)=>Response.json({error},{status});
function local(s:string){const d=new Date(s);if(!Number.isFinite(d.getTime()))return null;const p=Object.fromEntries(new Intl.DateTimeFormat("sv-SE",{timeZone:TZ,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(d).map(x=>[x.type,x.value]));return {date:`${p.year}-${p.month}-${p.day}`,time:`${p.hour}:${p.minute}`,second:p.second};}
export async function POST(request:Request){
  const user=await sessionUser();if(!user)return unauthorized();
  const v=await request.json().catch(()=>null);const title=norm(v?.title);const date=typeof v?.date==="string"?v.date:"";
  if(!title||title.length>140||(date&&!/^\d{4}-\d{2}-\d{2}$/.test(date)))return fail("Noem de exacte titel en eventueel de datum.",400);
  if(v?.kind==="taak"){
    try{const rows=(await listTasks(user.id)).filter(t=>norm(t.title)===title&&(!date||t.dueDate===date));if(rows.length!==1)return fail(rows.length?"Meerdere taken hebben die titel. Noem de datum.":"Geen exacte taak gevonden.");const t=rows[0];return Response.json({id:t.id,version:t.updatedAt,titel:t.title,datum:t.dueDate??"",begin:t.dueTime??"",einde:""});}catch{return fail("De taakopslag is niet beschikbaar.",503);}
  }
  if(v?.kind!=="afspraak"||!date)return fail("Noem ook de datum van de afspraak.",400);
  const access=await calendarAccess(request);if("error" in access)return fail("Agenda niet beschikbaar.",access.status);
  try{
    const calendars=await listWritableCalendars(access.token);if("error" in calendars)return fail("Geen gekoppelde schrijfbare agenda.");
    const start=zonedTimeToUtc(`${date}T00:00:00`,TZ);const next=new Date(Date.parse(`${date}T00:00:00Z`)+86400000).toISOString().slice(0,10);const end=zonedTimeToUtc(`${next}T00:00:00`,TZ);
    // All writable agendas, bounded single page each; incomplete results fail closed.
    if(calendars.calendars.length>20)return fail("Te veel agenda’s om de afspraak uniek te bevestigen.");
    const rows:any[]=[];
    for(const c of calendars.calendars){if(!c.id)continue;const url=new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(c.id)}/events`);url.search=new URLSearchParams({timeMin:start.toISOString(),timeMax:end.toISOString(),singleEvents:"true",showDeleted:"false",maxResults:"250",fields:"nextPageToken,items(id,etag,summary,start,end,status,attendees,attendeesOmitted,recurrence,recurringEventId,organizer,eventType,locked)"}).toString();const r=await fetch(url,{headers:{Authorization:`Bearer ${access.token}`},signal:AbortSignal.timeout(6000),cache:"no-store"});if(!r.ok)return fail("Niet alle agenda’s konden worden gecontroleerd.",502);const d=await r.json();if(d.nextPageToken)return fail("Te veel afspraken om dit uniek te bevestigen.");for(const e of d.items??[])if(norm(e.summary)===title&&e.status!=="cancelled")rows.push({...e,calendarId:c.id});}
    if(rows.length!==1)return fail(rows.length?"Meerdere afspraken hebben die titel en datum. Open de agenda om de juiste te kiezen.":"Geen exacte afspraak gevonden.");
    const e=rows[0];if(e.attendees?.length||e.attendeesOmitted||e.recurrence?.length||e.recurringEventId||e.organizer?.self!==true||e.locked||e.eventType!=="default")return fail("Afspraken met gasten, een andere organisator of herhaling wijzig ik niet via spraak.");
    if(!e.id||!e.etag)return fail("De afspraak heeft geen betrouwbare versie.");
    let begin="",einde="";if(e.start?.dateTime&&e.end?.dateTime){const a=local(e.start.dateTime),b=local(e.end.dateTime);if(!a||!b||a.date!==date||b.date!==date||a.second!=="00"||b.second!=="00"||b.time<=a.time)return fail("Deze afspraak loopt over meerdere dagen of heeft afwijkende tijden. Gebruik de agenda.");begin=a.time;einde=b.time;}else if(e.start?.date!==date||e.end?.date!==next)return fail("Meerdaagse afspraken wijzig ik niet via spraak.");
    return Response.json({id:e.id,version:e.etag,calendarId:e.calendarId,titel:e.summary,datum:date,begin,einde});
  }catch{return fail("De agenda kon niet volledig worden gecontroleerd.",503);}
}
