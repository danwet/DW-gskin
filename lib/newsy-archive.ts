import {bridgeExact,geldigNewsyCursor} from "./work-web-bridge-contract";
export type NewsyArtikel={id:string;titel:string;bron:"NOS";url:string;samenvatting:string;stamp:number;foto:string|null};
export type NewsyPagina={items:NewsyArtikel[];nextCursor:string|null};
const tekst=(v:unknown,max:number):v is string=>typeof v==="string"&&Array.from(v).length<=max&&!/[\p{Cc}<>]/u.test(v);
function nosUrl(raw:unknown,foto=false):raw is string{
 if(typeof raw!=="string"||raw.length>600)return false;
 try{const u=new URL(raw);return u.protocol==="https:"&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&(foto?u.hostname==="images.cdn.nos.nl"&&/\.(webp|jpe?g|png)$/i.test(u.pathname):["nos.nl","www.nos.nl"].includes(u.hostname)&&u.pathname.split("/").filter(Boolean).length>=2);}catch{return false;}
}
export function leesNewsyPagina(v:unknown):NewsyPagina|null{
 if(!bridgeExact(v,["items","nextCursor"])||!geldigNewsyCursor(v.nextCursor)||!Array.isArray(v.items)||v.items.length>80)return null;
 const ids=new Set<string>();const items:NewsyArtikel[]=[];
 for(const a of v.items){
  if(!bridgeExact(a,["id","titel","bron","url","samenvatting","stamp","foto"])||typeof a.id!=="string"||! /^[a-f0-9]{64}$/.test(a.id)||ids.has(a.id)||!tekst(a.titel,180)||!a.titel.trim()||a.bron!=="NOS"||!nosUrl(a.url)||!tekst(a.samenvatting,500)||typeof a.stamp!=="number"||!Number.isSafeInteger(a.stamp)||a.stamp<=0||a.stamp>Date.now()/1000+120||Date.now()/1000-a.stamp>30*86400+60||!(a.foto===null||nosUrl(a.foto,true)))return null;
  ids.add(a.id);items.push({id:a.id,titel:a.titel,bron:"NOS",url:a.url,samenvatting:a.samenvatting,stamp:a.stamp,foto:a.foto});
 }
 if(v.nextCursor!==null&&(!items.length||v.nextCursor!==items.at(-1)!.stamp+":"+items.at(-1)!.id))return null;
 return {items,nextCursor:v.nextCursor};
}
