"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  AFVAL_BAKKEN,
  AFVAL_STANDAARD_URL,
  afvalDagLabel,
  afvalMaandTitel,
  type AfvalAfspraak,
} from "@/lib/afvalkalender";
import { useApp } from "./AppProvider";

export function AfvalkalenderDocument({ url }: { url?: string }) {
  const { settings } = useApp();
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
      fetch("/api/afvalkalender/agenda?" + params, { signal: controller.signal, cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) throw new Error("Agenda mislukt.");
          return response.json();
        })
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
  }, [afvalUrl, postcode, huisnummer, bakkenSleutel, poging]);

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

  const gekozenBakken = AFVAL_BAKKEN.filter((bak) => bakken.includes(bak.id));
  const plaats = adres || [postcode, huisnummer].filter(Boolean).join(" ");

  return (
    <div className="gskin2-afval-doc">
      <header className="gskin2-afval-kop">
        <div>
          <p className="gskin2-afval-eyebrow">Afvalkalender</p>
          <h1>Komende 12 maanden</h1>
          {plaats && (
            <p className="gskin2-afval-sub">
              {plaats}
              {afspraken.length > 0 ? ` · ${afspraken.length} ophaalmomenten` : ""}
            </p>
          )}
        </div>
        {gekozenBakken.length > 0 && (
          <div className="gskin2-afval-legende">
            {gekozenBakken.map((bak) => (
              <span key={bak.id} className="gskin2-afval-chip">
                <span
                  className="gskin2-afval-dot"
                  style={{ "--punt": bak.kleur } as CSSProperties}
                  aria-hidden="true"
                />
                {bak.bak}
                <small>{bak.label}</small>
              </span>
            ))}
          </div>
        )}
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
              <h2>
                <span>{maand.titel}</span>
                <small>{maand.items.length}×</small>
              </h2>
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
  );
}
