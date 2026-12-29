"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  AFVAL_BAKKEN,AFVAL_STANDAARD_URL,
  afvalDagLabel,
  afvalMaandTitel,
  type AfvalAfspraak,
} from "@/lib/afvalkalender";
import {haalHvcLokaalAgenda,leesHvcLokaal} from "@/lib/phonic-afval";
import {dashboardDate} from "@/lib/tasks/day";
import { useApp } from "./AppProvider";

export function AfvalkalenderDocument({ url }: { url?: string }) {
  const { settings,desktop,account } = useApp();
  const afvalUrl = url?.trim() || (settings.afvalUrl ?? "").trim() || AFVAL_STANDAARD_URL;
  const postcode = (settings.afvalPostcode ?? "").trim();
  const huisnummer = (settings.afvalHuisnummer ?? "").trim();
  const bakken = settings.afvalBakken ?? [];
  const bakkenSleutel = bakken.join(",");
  const [afspraken, zetAfspraken] = useState<AfvalAfspraak[]>([]);
  const [adres, zetAdres] = useState("");
  const [laden, zetLaden] = useState(true);
  const [fout, zetFout] = useState("");
  const [poging, zetPoging] = useState(0);

  useEffect(() => {
    if (!postcode || !huisnummer) {
      zetAfspraken([]);
      zetAdres("");
      zetFout("Vul eerst je postcode en huisnummer in bij Instellingen → Thuis → Afvalkalender.");
      zetLaden(false);
      return;
    }
    if (!bakkenSleutel) {
      zetAfspraken([]);
      zetAdres("");
      zetFout("Kies minimaal één bak bij Instellingen → Thuis → Afvalkalender.");
      zetLaden(false);
      return;
    }
    const controller = new AbortController();
    let timer = 0;
    let pogingen = 0;
    zetLaden(true);
    zetFout("");
    const laad = () => {
      const params = new URLSearchParams({
        url: afvalUrl,
        postcode,
        huisnummer,
        bakken: bakkenSleutel,
      });
      const hvc=desktop?leesHvcLokaal(account?.email??""):null;
      const dag=dashboardDate(new Date()); const eind=new Date(dag+"T12:00:00Z");eind.setUTCFullYear(eind.getUTCFullYear()+1);
      const aanvraag=hvc?haalHvcLokaalAgenda(hvc,dag,fetch,controller.signal).then(rows=>({adres:"",afspraken:rows.filter(r=>r.datum<=eind.toISOString().slice(0,10)).flatMap(r=>{const b=AFVAL_BAKKEN.find(b=>b.id===r.bakId);return b?[{...r,bak:b.bak,label:b.label,kleur:b.kleur}]:[];})})):fetch("/api/afvalkalender/agenda?" + params, { signal: controller.signal, cache: "no-store" }).then(async response=>{if(!response.ok)throw Error("Agenda mislukt.");return response.json();});
      aanvraag
        .then((data) => {
          if (controller.signal.aborted) return;
          zetAfspraken(Array.isArray(data?.afspraken) ? data.afspraken : []);
          zetAdres(typeof data?.adres === "string" ? data.adres : "");
          zetLaden(false);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          if (pogingen++ < 1) {
            timer = window.setTimeout(laad, 800);
            return;
          }
          zetFout("De afvalkalender kon niet worden opgehaald.");
          zetLaden(false);
        });
    };
    laad();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [afvalUrl, postcode, huisnummer, bakkenSleutel, poging,desktop,account?.email]);

  const maanden = useMemo(() => {
    const lijst: { sleutel: string; titel: string; items: AfvalAfspraak[] }[] = [];
    for (const afspraak of afspraken) {
      const sleutel = afspraak.datum.slice(0, 7);
      const laatste = lijst[lijst.length - 1];
      if (laatste?.sleutel === sleutel) laatste.items.push(afspraak);
      else lijst.push({ sleutel, titel: afvalMaandTitel(afspraak.datum), items: [afspraak] });
    }
    return lijst;
  }, [afspraken]);

  const plaats = adres || [postcode, huisnummer].filter(Boolean).join(" ");

  return (
    <section className="atelier-mail gskin2-mailpapier gskin2-afval-preview">
      <div className="gskin2-afval-doc">
        <header className="gskin2-afval-kop">
          <div>
            <p className="gskin2-afval-voor">12 maanden</p>
            <h1>Afvalkalender</h1>
          </div>
          {plaats && <p className="gskin2-afval-adres">{plaats}</p>}
        </header>

        {laden ? (
          <div className="gskin2-afval-status" role="status">
            <span className="gskin2-afval-spinner" aria-hidden="true" />
            Kalender laden…
          </div>
        ) : fout ? (
          <div className="gskin2-afval-status is-fout" role="alert">
            <p>{fout}</p>
            <button type="button" className="gskin2-afval-knop" onClick={() => zetPoging((huidig) => huidig + 1)}>
              Opnieuw proberen
            </button>
          </div>
        ) : maanden.length === 0 ? (
          <div className="gskin2-afval-status" role="status">
            Geen ophaalmomenten gevonden voor de gekozen bakken.
          </div>
        ) : (
          <div className="gskin2-afval-maanden">
            {maanden.map((maand) => (
              <section key={maand.sleutel} className="gskin2-afval-maand">
                <h2>{maand.titel}</h2>
                <ul className="gskin2-afval-rijen">
                  {maand.items.map((afspraak, index) => (
                    <li key={`${afspraak.datum}-${afspraak.bakId}-${index}`} className="gskin2-afval-rij">
                      <span className="gskin2-afval-datum">{afvalDagLabel(afspraak.datum)}</span>
                      <span
                        className="gskin2-afval-dot"
                        style={{ "--punt": afspraak.kleur } as CSSProperties}
                        aria-hidden="true"
                      />
                      <span className="gskin2-afval-bak">
                        <strong>{afspraak.bak}</strong>
                        <small>{afspraak.label}</small>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
