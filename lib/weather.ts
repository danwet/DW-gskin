const labels: Record<number, string> = {
  0: "Helder",
  1: "Vrij helder",
  2: "Half bewolkt",
  3: "Bewolkt",
  45: "Mistig",
  48: "Mistig",
  51: "Motregen",
  53: "Motregen",
  55: "Motregen",
  61: "Regen",
  63: "Regen",
  65: "Regen",
  71: "Sneeuw",
  73: "Sneeuw",
  75: "Sneeuw",
  80: "Buien",
  81: "Buien",
  82: "Buien",
  95: "Onweer",
  96: "Onweer",
  99: "Onweer",
};

export function conditionLabel(code: number): string {
  return labels[code] ?? "Weer";
}

export function toFahrenheit(celsius: number): number {
  return Math.round((celsius * 9) / 5 + 32);
}

import type { WeatherNow } from "./types";

/** Only current, bounded public observations; never include coordinates or addresses. */
export function weerVoorSam(weather: WeatherNow | null | undefined, now = new Date()) {
  const f = weather?.forecast;
  const dag = now.toLocaleDateString("sv-SE",{timeZone:"Europe/Amsterdam"});
  if(!f || f.datum !== dag || !weather?.opgehaald || now.getTime() < weather.opgehaald || now.getTime()-weather.opgehaald > 30*60*1000)return null;
  const number = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null;
  const label = (v: unknown) => typeof v === "string" && [...Object.values(labels),"IJzel","Onbekend"].includes(v) ? v : "Onbekend";
  const plaats = weather.source === "city" && typeof weather.city === "string" ? weather.city.replace(/[^\p{L}\p{M} .'-]/gu,"").trim().slice(0,80) : weather.source === "gps" ? "bij je huidige locatie" : "onbekende locatie";
  const actueel=number(f.actueelCelsius,-100,100),minimum=number(f.minimumCelsius,-100,100),maximum=number(f.maximumCelsius,-100,100);
  if(actueel===null||minimum===null||maximum===null||minimum>maximum)return null;
  const rest=f.restVanDag;
  return {datum:dag,plaats,bron:"Open-Meteo",actueelCelsius:actueel,gevoelCelsius:number(f.gevoelCelsius,-120,120),conditieNu:label(f.conditieNu),conditieVandaag:label(f.conditieVandaag),minimumCelsius:minimum,maximumCelsius:maximum,gevoelMinCelsius:number(f.gevoelMinCelsius,-120,120),gevoelMaxCelsius:number(f.gevoelMaxCelsius,-120,120),maxNeerslagkansProcentVandaag:number(f.maxNeerslagkansProcentVandaag,0,100),maxWindKmU:number(f.maxWindKmU,0,400),restVanDag:rest?{minimumCelsius:number(rest.minimumCelsius,-100,100),maximumCelsius:number(rest.maximumCelsius,-100,100),maxNeerslagkansProcent:number(rest.maxNeerslagkansProcent,0,100)}:null};
}

/** Forecast only, never current temperature for a future day. */
export function weerMorgenVoorSam(weather: WeatherNow|null|undefined,now=new Date()){
  const f=weather?.morgen,dag=now.toLocaleDateString("sv-SE",{timeZone:"Europe/Amsterdam"});const date=new Date(dag+"T12:00:00Z");date.setUTCDate(date.getUTCDate()+1);const morgen=date.toISOString().slice(0,10);
  if(!f||f.datum!==morgen||weather?.forecast?.datum!==dag||!weather.opgehaald||now.getTime()<weather.opgehaald||now.getTime()-weather.opgehaald>30*60*1000)return null;
  const bounded=(v:unknown,min:number,max:number)=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max;
  if(!bounded(f.minimumCelsius,-100,100)||!bounded(f.maximumCelsius,-100,100)||f.minimumCelsius>f.maximumCelsius||!bounded(f.gevoelMinCelsius,-120,120)||!bounded(f.gevoelMaxCelsius,-120,120)||f.gevoelMinCelsius>f.gevoelMaxCelsius||!bounded(f.maxNeerslagkansProcent,0,100)||!bounded(f.maxWindKmU,0,400))return null;
  const plaats=weather.source==="city"&&typeof weather.city==="string"?weather.city.replace(/[^\p{L}\p{M} .'-]/gu,"").trim().slice(0,80):weather.source==="gps"?"bij je huidige locatie":"onbekende locatie";
  return {datum:morgen,plaats,bron:"Open-Meteo",conditieVerwachting:[...Object.values(labels),"IJzel","Onbekend"].includes(f.conditieVerwachting)?f.conditieVerwachting:"Onbekend",minimumCelsius:f.minimumCelsius,maximumCelsius:f.maximumCelsius,gevoelMinCelsius:f.gevoelMinCelsius,gevoelMaxCelsius:f.gevoelMaxCelsius,maxNeerslagkansProcent:f.maxNeerslagkansProcent,maxWindKmU:f.maxWindKmU};
}
