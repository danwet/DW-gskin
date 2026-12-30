"use client";

import { useEffect, useState } from "react";
import type { HueLamp } from "./hue";

export type ThuisVerbinding = { hue: boolean; sonos: boolean; lampen: HueLamp[] };
const lokaalAdres = "http://127.0.0.1:47183";

export function thuisWebVerzoek(pad: string, opties: RequestInit = {}) {
  const headers = new Headers(opties.headers);
  headers.set("x-gskin-thuis", "1");
  const verzoek = {
    ...opties, headers, credentials: "omit", cache: "no-store",
    targetAddressSpace: "loopback",
  } satisfies RequestInit & {targetAddressSpace: string};
  return fetch(lokaalAdres + "/native/thuis-web" + pad, verzoek);
}

export function useThuisVerbinding(desktop: boolean, actief: boolean, ip: string, sleutel: string, ids: number[], snelHue = false, account = "") {
  const [status, zetStatus] = useState<ThuisVerbinding | null>(null);
  const a = ids[0], b = ids[1];
  useEffect(() => {
    if (!actief) return;
    if (!desktop && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)) {
      zetStatus({hue:false,sonos:false,lampen:[]});
      return;
    }
    let gestopt = false;
    let timer: number | undefined;
    let hueTimer: number | undefined;
    let controller: AbortController | undefined;
    let hueController: AbortController | undefined;
    let fouten = 0;
    let opnieuw = false;
    const hueBasis = desktop && !!ip.trim() && !!sleutel.trim() && !!a && !!b;
    const hueActief = hueBasis && snelHue;
    const laad = async () => {
      if (controller) { opnieuw = true; return; }
      window.clearTimeout(timer);
      controller = new AbortController();
      const timeout = window.setTimeout(() => controller?.abort(), 10_000);
      try {
        const response = desktop
          ? await fetch("/native/thuis", {
            method: "POST", headers: {"Content-Type":"application/json"},
            body: JSON.stringify({account,hue: ip.trim() && sleutel.trim() && a && b
              ? {ip:ip.trim(),sleutel:sleutel.trim(),ids:[a,b]} : null}),
            signal:controller.signal, cache:"no-store",
          })
          : await thuisWebVerzoek("", {signal:controller.signal});
        if (!response.ok) throw new Error();
        const data = await response.json() as ThuisVerbinding;
        fouten = 0;
        if (!gestopt) zetStatus({hue:data.hue === true,sonos:data.sonos === true,lampen:Array.isArray(data.lampen)?data.lampen:[]});
      } catch {
        fouten++;
        if (!gestopt) zetStatus(huidig => huidig && (huidig.hue || huidig.sonos) && fouten < 2
          ? huidig : {hue:false,sonos:false,lampen:[]});
      } finally {
        window.clearTimeout(timeout);
        controller = undefined;
        if (!gestopt) {
          const wachttijd = opnieuw ? 0 : 30_000;
          opnieuw = false;
          timer = window.setTimeout(laad,wachttijd);
        }
      }
    };
    // Lokale Hue-status apart en sneller verversen zolang Thuis open is, zodat
    // wijzigingen via de Hue-app of een schakelaar snel op straat te zien zijn.
    const laadHue = async () => {
      if (!hueBasis || hueController || document.hidden) return;
      hueController = new AbortController();
      const timeout = window.setTimeout(() => hueController?.abort(), 5_000);
      try {
        const response = await fetch("/native/hue/lampen", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ip: ip.trim(), sleutel: sleutel.trim() }),
          signal: hueController.signal, cache: "no-store",
        });
        if (!response.ok) return;
        const data = await response.json() as { lampen?: HueLamp[] };
        const alle = Array.isArray(data.lampen) ? data.lampen : [];
        const lampen = [a, b].map((id) => alle.find((lamp) => lamp.id === id)).filter((lamp): lamp is HueLamp => !!lamp);
        if (gestopt || lampen.length !== 2) return;
        zetStatus((huidig) => huidig
          ? { ...huidig, hue: true, lampen }
          : { hue: true, sonos: false, lampen });
      } catch {
        // De algemene verbindingscheck bepaalt of Hue als niet-beschikbaar wordt getoond.
      } finally {
        window.clearTimeout(timeout);
        hueController = undefined;
      }
    };
    const vernieuw = () => { void laad(); if (hueBasis) void laadHue(); };
    const bijZichtbaarheid = () => { if (!document.hidden) { void laad(); void laadHue(); } };
    window.addEventListener("gskin2:thuis-verbinding",vernieuw);
    document.addEventListener("visibilitychange", bijZichtbaarheid);
    window.addEventListener("focus", bijZichtbaarheid);
    void laad();
    if (hueActief) { void laadHue(); hueTimer = window.setInterval(() => void laadHue(), 6_000); }
    return () => {
      gestopt = true;
      controller?.abort();
      hueController?.abort();
      window.clearTimeout(timer);
      window.clearTimeout(hueTimer);
      window.clearInterval(hueTimer);
      window.removeEventListener("gskin2:thuis-verbinding",vernieuw);
      document.removeEventListener("visibilitychange", bijZichtbaarheid);
      window.removeEventListener("focus", bijZichtbaarheid);
    };
  },[desktop,actief,ip,sleutel,a,b,snelHue,account]);
  return status;
}
