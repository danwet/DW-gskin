import type { MailAssessment } from "./types";
import { dedupeInvoices, factuurSleutel } from "./factuur-samenvoegen";
import { dashboardDate } from "../tasks/day";
import { heeftGeenActie, schoneActie } from "../actie-tekst";
import { zonderBedrijfsvorm } from "../adres";

const dagMs=86400000;
function kalenderdag(waarde?:string|null) {
  if (!waarde || !/^\d{4}-\d\d-\d\d(?:T|$)/.test(waarde)) return;
  const tijd=Date.parse(waarde);
  if (!Number.isFinite(tijd)) return;
  if (waarde.includes("T")) return new Date(tijd).toLocaleDateString("sv-SE",{timeZone:"Europe/Amsterdam"});
  if (new Date(tijd).toISOString().slice(0,10)===waarde) return waarde;
}

export function komendeActies(items:MailAssessment[],nu:Date) {
  const vandaag=dashboardDate(nu);
  const betaald=new Set(items.filter(i=>i.paidAt || i.invoice?.paymentStatus==="paid_confirmed")
    .map(factuurSleutel).filter(Boolean));
  return dedupeInvoices(items).flatMap(item=>{
    const f=item.invoice;
    if (item.handledAt || item.handledByUser || item.archivedAt || item.paidAt ||
      f?.paymentStatus==="paid_confirmed" || betaald.has(factuurSleutel(item)) ||
      item.declaration==="declared" || item.declaration==="pending" ||
      (item.sentAt && Date.parse(item.sentAt)>=Date.parse(item.receivedAt)) ||
      (item.payment && !item.paymentFailed)) return [];
    const taak=item.classification==="action_needed" || item.classification==="reply_needed" ||
      (item.classification==="waiting" && !heeftGeenActie(item) && !!item.nextAction) ||
      item.focusCorrectie==="moet" || item.focusCorrectie==="mag";
    if (!taak && !f) return [];
    const dag=kalenderdag(f?.dueDate) ?? (!item.deadlineIsEstimate ? kalenderdag(item.deadline) : undefined);
    if (!dag || dag<=vandaag) return [];
    const dagen=(Date.parse(dag)-Date.parse(vandaag))/dagMs;
    let titel=schoneActie(item.nextAction);
    if (item.incasso && f) {
      // "Incasso" vervangt "Betaal", maar noem wél van wie het geld komt.
      titel = "Incasso " + (zonderBedrijfsvorm(f.supplier ?? "") || item.from || "factuur");
    } else if (f && !item.paymentFailed && (/^betaal\b/i.test(titel) || f.paymentStatus==="open_per_sender")) {
      const bron=[f.supplier,item.from,item.subject,titel].join(" ");
      if (/\bcjib\b|centraal justitieel incassobureau/i.test(bron)) titel="Betaal CJIB-boete";
      else if (/\btandarts/i.test(bron)) titel="Betaal tandartsfactuur";
      else if (!titel || /^betaal(?: de)?(?: factuur)?(?: €.*)?$/i.test(titel)) titel="Betaal "+(f.supplier || item.from || "factuur");
    }
    const bedrag=f?.amount!=null && Number.isFinite(f.amount) && /^[A-Z]{3}$/.test(f.currency??"") ?
      f.amount.toLocaleString("nl-NL",{style:"currency",currency:f.currency,minimumFractionDigits:Number.isInteger(f.amount)?0:2}) : "";
    if (bedrag) titel=titel.replace(/\s*€\s*[\d.,]+/,"").trim();
    if (!titel || heeftGeenActie(item)) titel=item.shortSubject || item.subject;
    return [{item,titel,bedrag,dag,dagen}];
  }).sort((a,b)=>a.dagen-b.dagen);
}
export type KomendeActie=ReturnType<typeof komendeActies>[number];
