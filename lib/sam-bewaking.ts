import type { MailAssessment } from "./agent/types";
import type { AfvalAfspraak } from "./afvalkalender";
import { komendeActies } from "./agent/komende-acties";
import { factuurSleutel } from "./agent/factuur-samenvoegen";
import { geplandeIncassodatum } from "./agent/incasso";
import { shiftDag } from "./tasks/day";

const dagNL = (d: Date) => d.toLocaleDateString("sv-SE", {timeZone:"Europe/Amsterdam"});
const uurNL = (d: Date) => Number(new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Amsterdam",hour:"2-digit",hourCycle:"h23"}).format(d));
const schoon = (s:string) => s.replace(/https?:\/\/\S+|\S+@\S+|<[^>]*>/g,"").trim().slice(0,120);
export type Betaaltermijn = { sleutel:string; leverancier:string; vervalt:string; dagen:number; status:"open_per_sender"|"unknown" };
export function betaaltermijnen(items: MailAssessment[], nu: Date): Betaaltermijn[] {
  return komendeActies(items,nu).flatMap(({item,dag}) => {
    const f=item.invoice;
    if (!f || item.incasso || geplandeIncassodatum(item) || item.paidAt || f.paymentStatus==="paid_confirmed" || item.savedAt ||
        (item.snoozedUntil && Date.parse(item.snoozedUntil)>nu.getTime())) return [];
    const leverancier=schoon(f.supplier || item.from || item.shortSubject || item.subject);
    if (!leverancier || !dag) return [];
    return [{sleutel:factuurSleutel(item)||item.conversationId,leverancier,vervalt:dag,
      dagen:Math.round((Date.parse(dag)-Date.parse(dagNL(nu)))/86400000),
      status:(f.paymentStatus==="open_per_sender"&&!item.payment ? "open_per_sender" : "unknown") as Betaaltermijn["status"]}];
  });
}
export type SamHerinnering = { sleutel:string; soort:"afval"|"factuur"|"reis"; naam:string; datum:string; status?:Betaaltermijn["status"]; fase:string; tekst:string; fileKaartId?:string; fileVertraging?:boolean };
export function samHerinneringen(afval: AfvalAfspraak[], facturen: Betaaltermijn[], nu:Date): SamHerinnering[] {
  const vandaag=dagNL(nu), morgen=shiftDag(vandaag,1), uur=uurNL(nu);
  const uit:SamHerinnering[]=[];
  for(const a of afval) {
    if (!(a.datum===morgen&&uur>=19 || a.datum===vandaag&&uur>=5&&uur<9)) continue;
    const fase=a.datum===morgen?"morgen":"vandaag";
    uit.push({sleutel:JSON.stringify(["afval",a.bakId,a.datum]),soort:"afval",naam:a.bak,datum:a.datum,fase,
      tekst:`${fase==="morgen"?"Morgen":"Vandaag"} wordt de ${a.bak.toLowerCase()} opgehaald. Zet die aan de weg.`});
  }
  if(uur>=9&&uur<21) for(const f of facturen) {
    if(f.dagen>3)continue;
    const fase=f.dagen<0?"verlopen":f.dagen===0?"vandaag":"binnenkort";
    const wanneer=fase==="verlopen"?"is verstreken":fase==="vandaag"?"verstrijkt vandaag":f.dagen===1?"verstrijkt morgen":`verstrijkt over ${f.dagen} dagen`;
    const actie=f.status==="unknown"?"Controleer of je die al betaald hebt.":"Controleer de factuur en betaal op tijd als die nog openstaat.";
    uit.push({sleutel:JSON.stringify(["factuur",f.sleutel,f.vervalt,fase]),soort:"factuur",naam:f.leverancier,datum:f.vervalt,status:f.status,fase,
      tekst:`De betaaltermijn van ${f.leverancier} ${wanneer}. ${actie}`});
  }
  return uit;
}
