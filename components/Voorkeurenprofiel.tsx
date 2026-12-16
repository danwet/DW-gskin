"use client";

import { useEffect, useState } from "react";
import type { ProfielSleutel, Voorkeurenprofiel } from "@/lib/agent/mail-voorkeur";
import { wijzig } from "./MailGeheugen";

const profielGewijzigd = "gskin:voorkeuren-gewijzigd";

export function useVoorkeurenprofiel(actief = true, syncNonce = 0) {
  const [profiel, zetProfiel] = useState<Voorkeurenprofiel | null>(null);
  const [fout, zetFout] = useState("");
  useEffect(() => {
    if (!actief) return;
    let aanvraag: AbortController | undefined;
    function lees() {
      aanvraag?.abort();
      const controller = new AbortController();
      aanvraag = controller;
      fetch("/api/mail-voorkeuren", { cache: "no-store", signal: controller.signal }).then(async antwoord => {
        if (!antwoord.ok) throw new Error();
        const data = await antwoord.json();
        if (!controller.signal.aborted) {
          zetProfiel(data.profiel);
          zetFout("");
        }
      }).catch(() => {
        if (!controller.signal.aborted) zetFout("Interesseprofiel kon niet worden geladen.");
      });
    }
    lees();
    window.addEventListener(profielGewijzigd, lees);
    return () => {
      aanvraag?.abort();
      window.removeEventListener(profielGewijzigd, lees);
    };
  }, [actief, syncNonce]);
  return { profiel, zetProfiel, fout };
}

const keuzes: { sleutel: ProfielSleutel; titel: string; label: string; uitleg: string }[] = [
  { sleutel: "zelfDeclareren", titel: "Declaratiepot", label: "Ik bepaal zelf wanneer ik declareer",
    uitleg: "Je saldo blijft zichtbaar bij Declareren. Vooruitblik noemt een declaratie alleen als er een concrete deadline is." },
  { sleutel: "bundelFacturen", titel: "Facturen", label: "Bundel facturen van dezelfde leverancier met dezelfde vervaldatum",
    uitleg: "Bij gelijke valuta zie je één totaal. Elk bedrag, de details en de eigen betaal-QR blijven bereikbaar." },
  { sleutel: "tijdslotEerst", titel: "Prioriteit", label: "Geef een tijdslot dat vandaag vervalt voorrang op een factuur die morgen vervalt",
    uitleg: "Vooruitblik gebruikt hiervoor de bekende deadline uit de mail." },
];

export function ProfielKeuzes() {
  const { profiel, zetProfiel, fout } = useVoorkeurenprofiel();
  const [bezig, zetBezig] = useState(false);
  const [status, zetStatus] = useState("");
  const [opslagFout, zetOpslagFout] = useState("");

  async function opslaan(sleutel: ProfielSleutel, actief: boolean) {
    zetBezig(true);
    zetStatus("Opslaan…");
    zetOpslagFout("");
    try {
      const data = await wijzig({ actie: "profiel", sleutel, actief });
      zetProfiel(data.profiel);
      zetStatus("Opgeslagen.");
      window.dispatchEvent(new Event(profielGewijzigd));
    } catch (error) {
      zetStatus("");
      zetOpslagFout(error instanceof Error ? error.message : "Opslaan is mislukt.");
    } finally {
      zetBezig(false);
    }
  }

  return <section className="gskin-mailgeheugen">
    {keuzes.map(({ sleutel, titel, label, uitleg }) => <fieldset key={sleutel} className="px-4 py-3">
      <legend className="font-medium">{titel}</legend>
      <label>
        <input type="checkbox" checked={profiel?.[sleutel] ?? false} disabled={!profiel || bezig}
          aria-describedby={sleutel + "-uitleg"} onChange={event => void opslaan(sleutel, event.target.checked)} />
        {" "}{label}
      </label>
      <p id={sleutel + "-uitleg"} className="text-sm text-[var(--muted)]">{uitleg}</p>
    </fieldset>)}
    <p role="status">{status || (!profiel && !fout ? "Interesseprofiel laden…" : "")}</p>
    {(opslagFout || fout) && <p role="alert">{opslagFout || fout}</p>}
  </section>;
}
