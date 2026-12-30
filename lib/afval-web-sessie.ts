import type {AfvalInstellingen} from "./afvalkalender";
export type AfvalWebSessie={account:string;waarden:AfvalInstellingen};
type Controle={urlOk:boolean;adres:string|null;sleutel:string};
const eigenaar=(a:string)=>a.trim().toLowerCase();
export function tijdelijkeAfvalKeuze(account:string,waarden:AfvalInstellingen,controle:Controle,status:number):AfvalWebSessie|null {
  const {url,postcode,huisnummer,bakken}=waarden;
  if(status!==503||!eigenaar(account)||!controle.urlOk||!controle.adres?.trim()||controle.sleutel!==[url,postcode,huisnummer].join("|"))return null;
  if(!/^[1-9]\d{3}[A-Z]{2}$/.test(postcode.replace(/\s+/g,"").toUpperCase())||!/^\d+[a-zA-Z]?$/.test(huisnummer))return null;
  try{const u=new URL(url||"https://www.hvcgroep.nl/afval/afvalkalender");if(u.protocol!=="https:"||u.port||u.username||u.password||!["www.hvcgroep.nl","hvcgroep.nl"].includes(u.hostname))return null;}catch{return null;}
  if(!bakken.every(b=>["papier","plastic","gft"].includes(b)))return null;
  return {account:eigenaar(account),waarden:{url:url||"https://www.hvcgroep.nl/afval/afvalkalender",postcode,huisnummer,bakken:[...new Set(bakken)]}};
}
export function afvalSessiePatch(sessie:AfvalWebSessie|null,account:string){
  if(!sessie||!account||sessie.account!==eigenaar(account))return null;
  const {url,postcode,huisnummer,bakken}=sessie.waarden;
  return {afvalUrl:url,afvalPostcode:postcode,afvalHuisnummer:huisnummer,afvalBakken:bakken};
}
