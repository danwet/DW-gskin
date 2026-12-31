"use client";

import { useEffect, useState } from "react";
import type { Kijkmoment } from "./youtube-leren";

// Welke YouTube-video er nu actief is in de app en of hij speelt of pauzeert
// (één tegelijk). De kaart en de play/pauze-knop naast het Media-label volgen
// deze stand; het losse venster (pop-out) meldt alleen "speelt of niet".
export type VideoStatus = { id: string | null; speelt: boolean };
let status: VideoStatus = { id: null, speelt: false };
const luisteraars = new Set<(s: VideoStatus) => void>();
let losseSpeler: { id: string; venster: Window; frame: HTMLIFrameElement; sleutel: string } | null = null;
let macPopoutId: string | null = null;
let macExternId: string | null = null;
let instellingenSpeler:{id:string;owner:string;muted:boolean}|null=null;
const eigenaar=(s:string)=>s.trim().toLowerCase();
export function bewaarMacInstellingenSpeler(id:string,account:string,muted:boolean,pad:string){
  if(!account||!/^\/instellingen(?:\/|$)/.test(pad)||macPopoutId!==id||macExternId===id||status.id!==id)return false;
  instellingenSpeler={id,owner:eigenaar(account),muted};return true;
}
/** Hide only the same active native window; keep its player/session untouched. */
export function verbergMacInstellingenSpeler(id:string,account:string,muted:boolean,pad:string,volgorde:number,send:typeof fetch=fetch){
 if(!bewaarMacInstellingenSpeler(id,account,muted,pad))return false;
 const hide=()=>send("/native/youtube-speler/positie",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({x:0,y:0,breedte:1,hoogte:1,zichtbaar:false,volgorde}),keepalive:true}).then(r=>{if(!r.ok)throw Error();});
 void hide().catch(()=>{if(leesMacInstellingenSpeler(account,id)&&typeof window!=="undefined"&&/^\/instellingen(?:\/|$)/.test(window.location.pathname))void hide().catch(()=>{});});return true;
}
export function leesMacInstellingenSpeler(account:string,id?:string){return instellingenSpeler?.owner===eigenaar(account)&&(!id||instellingenSpeler.id===id)?instellingenSpeler:null;}
export function neemMacInstellingenSpeler(account:string,id:string){if(leesMacInstellingenSpeler(account,id))instellingenSpeler=null;}
export function wisMacInstellingenSpeler(account:string){const s=leesMacInstellingenSpeler(account);if(!s)return null;instellingenSpeler=null;return s.id;}

function zetStatus(volgende: VideoStatus) {
  if (status.id === volgende.id && status.speelt === volgende.speelt) return;
  status = volgende;
  luisteraars.forEach(l => l(status));
}

/** Video speelt: id wordt de actieve video (speelt = true). */
export function zetAfspelendeVideo(id: string | null) {
  zetStatus({ id, speelt: id !== null });
}

/** Video blijft actief, maar pauzeert/verder afspelen. */
export function meldVideoStatus(id: string | null, speelt: boolean) {
  zetStatus({ id, speelt });
}

export function wisAfspelendeVideo(alleenAls: string | null) {
  if (status.id === alleenAls) zetStatus({ id: null, speelt: false });
}

export function wisActieveVideo() {
  if (status.id) zetStatus({ id: null, speelt: false });
}

export function speeltInLosVenster(id: string) {
  return losseSpeler?.id === id && !losseSpeler.venster.closed;
}

export function zetMacPopout(id: string | null) {
  macPopoutId = id;
}

export function isMacPopout(id: string) {
  return macPopoutId === id;
}

// Of de native speler op dit moment echt in een popout staat (en niet ingebed
// in de kaart). Nodig om na een lijstwissel de kaart weer als popout te tonen.
export function zetMacExtern(id: string | null) {
  macExternId = id;
}

export function isMacExtern(id: string) {
  return macExternId === id;
}

export function wisMacExtern(id: string) {
  if (macExternId === id) macExternId = null;
}

// In welke Media-modus (YouTube/Focus) de uitgepopt staande video thuishoort.
// De pop-out mag pas sluiten wanneer de gebruiker diezelfde lijst ziet.
let losseModus: "standaard" | "focus" | null = null;
export function zetLosseModus(modus: "standaard" | "focus" | null) {
  losseModus = modus;
}
export function leesLosseModus() {
  return losseModus;
}

export function bedienLosVenster(id: string, opdracht: string, waarde?: number) {
  const speler = losseSpeler;
  if (!speler || speler.id !== id || speler.venster.closed || !speler.frame.contentWindow) return false;
  speler.frame.contentWindow.postMessage({
    type: "gskin-youtube-bediening", id, sleutel: speler.sleutel, opdracht,
    ...(waarde !== undefined ? { waarde } : {}),
  }, window.location.origin);
  return true;
}

export function schakelLosVenster(id: string) {
  return bedienLosVenster(id, status.speelt ? "pauseVideo" : "playVideo");
}

export function sluitLosVenster() {
  if (!losseSpeler) return;
  const { id, venster } = losseSpeler;
  losseSpeler = null;
  wisAfspelendeVideo(id);
  venster.close();
}

type LosKijkmoment = Pick<Kijkmoment, "volledig" | "gespeeld" | "duur" | "percentage">;

export function volgLosVenster(id: string, venster: Window, frame: HTMLIFrameElement, opKijkmoment: (moment: LosKijkmoment) => void, opVoortgang: (seconden: number) => void) {
  sluitLosVenster();
  // De dashboardknop en de speler staan in verschillende vensters. De
  // bediening gebruikt een sleutel uit het iframe-fragment, ook zonder opener.
  const sleutel = crypto.randomUUID();
  const url = new URL(frame.src);
  url.hash = sleutel;
  frame.src = url.href;
  losseSpeler = { id, venster, frame, sleutel };
  // De afspeelpagina bevestigt zelf spelen/pauzeren. Deze luisteraar hangt
  // aan de pop-out en blijft bestaan als de dashboardkaart verdwijnt.
  const luister = (event: MessageEvent) => {
    if (losseSpeler?.venster !== venster || event.origin !== window.location.origin || event.source !== frame.contentWindow ||
        event.data?.id !== id) return;
    if (event.data.type === "gskin-youtube-kijkmoment" && typeof event.data.volledig === "boolean") {
      opKijkmoment({
        volledig: event.data.volledig,
        gespeeld: Number.isFinite(event.data.gespeeld) ? event.data.gespeeld : undefined,
        duur: Number.isFinite(event.data.duur) ? event.data.duur : undefined,
        percentage: Number.isFinite(event.data.percentage) ? event.data.percentage : undefined,
      });
    }
    if (event.data.type === "gskin-youtube-voortgang" && Number.isFinite(event.data.seconden)) {
      opVoortgang(event.data.seconden);
    }
    if (event.data.type !== "gskin-youtube-speler") return;
    if (event.data.staat === 1) zetAfspelendeVideo(id);
    if (event.data.staat === 2) meldVideoStatus(id, false);
    if (event.data.staat === 0) {
      wisAfspelendeVideo(id);
      window.dispatchEvent(new CustomEvent("gskin2:video-einde", { detail: { id } }));
    }
  };
  venster.addEventListener("message", luister);
  venster.addEventListener("pagehide", () => {
    if (losseSpeler?.venster !== venster) return;
    losseSpeler = null;
    wisAfspelendeVideo(id);
  }, { once: true });
}

/** Id van de actieve video (speelt of pauzeert), of null. */
export function gebruikAfspelendeVideo(): string | null {
  const [s, setS] = useState(status);
  useEffect(() => {
    luisteraars.add(setS);
    return () => { luisteraars.delete(setS); };
  }, []);
  return s.id;
}

/** Volledige stand (id + speelt/pauze) voor de play/pauze-knop. */
export function gebruikVideoStatus(): VideoStatus {
  const [s, setS] = useState(status);
  useEffect(() => {
    luisteraars.add(setS);
    return () => { luisteraars.delete(setS); };
  }, []);
  return s;
}
