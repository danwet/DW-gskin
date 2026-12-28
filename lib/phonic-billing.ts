"use client";
/** A billing message is evidence for the display only, never permission to
 * make requests, buy credits, relax the independent local safety cap or log in.
 * No assumed sender authenticity from a From header. */
export type PhonicBillingMail={fromEmail:string;subject:string;receivedAt:string;sourceMessageId?:string;body?:string;snippet?:string};
export type PhonicBillingNotice={id:string;receivedAt:string;reset?:string;balance?:number;resetConfirmed?:boolean};
export const PHONIC_BILLING_EVENT="gskin:phonic-billing";
const STORAGE=(account:string)=>"gskin-phonic-billing-v1:"+account.trim().toLowerCase();
const months=["january","february","march","april","may","june","july","august","september","october","november","december"];
const pad=(n:number)=>String(n).padStart(2,"0");
const validDate=(y:number,m:number,d:number)=>{
  if(y<2026||m<1||m>12||d<1||d>31)return undefined;
  const dt=new Date(Date.UTC(y,m-1,d));
  return dt.getUTCFullYear()===y&&dt.getUTCMonth()===m-1&&dt.getUTCDate()===d?`${y}-${pad(m)}-${pad(d)}`:undefined;
};
const absoluteDate=(line:string)=>{
  const iso=line.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);if(iso)return validDate(+iso[1],+iso[2],+iso[3]);
  const md=line.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,\s*|\s+)(20\d{2})\b/i);
  if(md)return validDate(+md[3],months.indexOf(md[1].toLowerCase())+1,+md[2]);
  const dm=line.match(/\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})\b/i);
  if(dm)return validDate(+dm[3],months.indexOf(dm[2].toLowerCase())+1,+dm[1]);
  return undefined;
};
export function phonicBillingCandidate(mail:PhonicBillingMail){
  return /^[\w.+-]+@(?:[\w-]+\.)*phonic\.(?:ai|co)$/i.test(mail.fromEmail.trim())&&
    /\b(?:credit(?:s)?|balance|billing|usage|allowance|reset|renewal|refill|tegoed|saldo)\b/i.test(mail.subject);
}
export function parsePhonicBilling(mail:PhonicBillingMail):PhonicBillingNotice|undefined {
  if(!phonicBillingCandidate(mail)||!mail.sourceMessageId||!Number.isFinite(Date.parse(mail.receivedAt)))return;
  const recent=new Date(mail.receivedAt).toISOString().slice(0,10);
  // Only process the new message, not quoted history and not model-generated interpretations.
  const text=(mail.subject+"\n"+(mail.body??mail.snippet??"")).replace(/<[^>]+>/g," ").replace(/\r/g,"").split(/\n(?:On .*wrote:|Van:|From:|-----Original Message-----|>)/i)[0].slice(0,16000);
  const lines=text.split(/[\n;]+/).map(x=>x.trim()).filter(Boolean);
  let reset:string|undefined,balance:number|undefined,resetConfirmed=false;
  for(const line of lines){
    if(/\b(?:credits?|allowance|balance|tegoed)\b/i.test(line)&&/\b(?:next reset|renew(?:s|al)? on|reset(?:s|ting)? on|will reset|refill(?:s|ed)? on|replenish(?:es|ed)? on|new credits on)\b/i.test(line)){
      const date=absoluteDate(line);
      // The next reset may be on the notice day, never by an old quoted date.
      if(date&&date>=recent&&Date.parse(date)-Date.parse(recent)<=62*86400000)reset=date;
    }
    if(/\b(?:credits?|allowance|balance|tegoed)\b/i.test(line)&&/\b(?:have been|has been|were|was) (?:reset|refilled|renewed|replenished)\b/i.test(line)){
      const date=absoluteDate(line)??recent;
      if(date<=recent&&Date.parse(recent)-Date.parse(date)<=3*86400000){resetConfirmed=true;}
    }
    // Explicit USD remaining/available balance, not spend, limit, or price.
    const dollar=line.match(/(?:remaining (?:credit(?:s)?|balance)|(?:credit |available |remaining )?balance(?: remaining)?|available (?:credit(?:s)?|balance)|you (?:now )?have)\s*(?:is|of|:)?\s*(?:US\s*\$|USD\s*|\$)\s*(\d{1,5}(?:\.\d{1,2})?)(?:\b|$)/i);
    if(dollar){const n=Number(dollar[1]);if(Number.isFinite(n)&&n>=0&&n<=10000)balance=n;}
  }
  if(reset===undefined&&balance===undefined&&!resetConfirmed)return;
  return {id:mail.sourceMessageId,receivedAt:mail.receivedAt,reset,balance,resetConfirmed};
}
export function leesPhonicBilling(account:string):PhonicBillingNotice[]{
  try{const a=JSON.parse(localStorage.getItem(STORAGE(account))??"[]");return Array.isArray(a)?a.filter(x=>x&&typeof x.id==="string"&&Number.isFinite(Date.parse(x.receivedAt))).slice(-25):[];}catch{return [];}
}
export function bewaarPhonicBilling(account:string,notice:PhonicBillingNotice){
  const old=leesPhonicBilling(account);if(old.some(x=>x.id===notice.id))return;
  localStorage.setItem(STORAGE(account),JSON.stringify([...old,notice].sort((a,b)=>a.receivedAt.localeCompare(b.receivedAt)).slice(-25)));
  window.dispatchEvent(new Event(PHONIC_BILLING_EVENT));
}
export function phonicBillingDisplay(notices:PhonicBillingNotice[],now=new Date()){
  const ordered=[...notices].sort((a,b)=>b.receivedAt.localeCompare(a.receivedAt));
  const reset=ordered.find(n=>n.reset);
  const balance=ordered.find(n=>typeof n.balance==="number");
  const actualReset=ordered.find(n=>n.resetConfirmed===true);
  const passed=!!reset?.reset&&now.getTime()>=Date.parse(reset.reset+"T00:00:00Z");
  const newBalance=balance&&(!passed||!reset?.reset||Date.parse(balance.receivedAt)>=Date.parse(reset.reset+"T00:00:00Z"))?balance:undefined;
  return {reset:reset?.reset,resetReceivedAt:reset?.receivedAt,passed,balance:newBalance?.balance,balanceReceivedAt:newBalance?.receivedAt,confirmedResetAt:actualReset?.receivedAt};
}
