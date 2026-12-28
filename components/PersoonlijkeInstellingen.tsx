"use client";

import { useEffect, useRef, useState } from "react";
import {
  STANDAARD_PERSOONLIJKE_DETAILS,
  PERSOONLIJKE_INSTRUCTIES_GEWIJZIGD,
  STANDAARD_WERKAFSPRAKEN,
  type PersoonlijkeInstructies,
} from "@/lib/persoonlijke-instructies";

type Veld = "werkafspraken" | "persoonlijkeDetails";

const veldClass =
  "mt-3 min-h-[240px] w-full resize-y rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-3 text-[13.5px] leading-[1.6] text-[var(--ink)] outline-none focus:border-[var(--blue)]";

const knopClass =
  "btn-primary focus-ring shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold disabled:opacity-60";

export function PersoonlijkeInstellingen() {
  const [waarden, zetWaarden] = useState<PersoonlijkeInstructies>({
    werkafspraken: STANDAARD_WERKAFSPRAKEN,
    persoonlijkeDetails: STANDAARD_PERSOONLIJKE_DETAILS,
  });
  const [laden, zetLaden] = useState(true);
  const [bezig, zetBezig] = useState<Veld | null>(null);
  const [melding, zetMelding] = useState("");
  const [fout, zetFout] = useState("");
  const meldingTimer = useRef<number | null>(null);

  useEffect(() => {
    const c = new AbortController();
    fetch("/api/persoonlijke-instructies", { cache: "no-store", signal: c.signal })
      .then(async r => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(typeof data.error === "string" ? data.error : "Laden mislukt.");
        if (c.signal.aborted) return;
        zetWaarden({
          werkafspraken: typeof data.werkafspraken === "string" ? data.werkafspraken : STANDAARD_WERKAFSPRAKEN,
          persoonlijkeDetails: typeof data.persoonlijkeDetails === "string" ? data.persoonlijkeDetails : STANDAARD_PERSOONLIJKE_DETAILS,
        });
        zetFout("");
      })
      .catch(() => { if (!c.signal.aborted) zetFout("Persoonlijke voorkeuren konden niet worden geladen."); })
      .finally(() => { if (!c.signal.aborted) zetLaden(false); });
    return () => {
      c.abort();
      if (meldingTimer.current) window.clearTimeout(meldingTimer.current);
    };
  }, []);

  async function opslaan(veld: Veld) {
    if (bezig) return;
    zetBezig(veld);
    zetFout("");
    zetMelding("");
    try {
      const r = await fetch("/api/persoonlijke-instructies", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [veld]: waarden[veld] }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(typeof data.error === "string" ? data.error : "Opslaan mislukt.");
      zetWaarden(huidig => ({
        ...huidig,
        werkafspraken: typeof data.werkafspraken === "string" ? data.werkafspraken : huidig.werkafspraken,
        persoonlijkeDetails: typeof data.persoonlijkeDetails === "string" ? data.persoonlijkeDetails : huidig.persoonlijkeDetails,
      }));
      window.dispatchEvent(new Event(PERSOONLIJKE_INSTRUCTIES_GEWIJZIGD));
      zetMelding(data.verwerkt ? "Door AI verwerkt en opgeslagen." : "Opgeslagen.");
      if (meldingTimer.current) window.clearTimeout(meldingTimer.current);
      meldingTimer.current = window.setTimeout(() => zetMelding(""), 2500);
    } catch (error) {
      zetFout(error instanceof Error ? error.message : "Opslaan mislukt.");
    } finally {
      zetBezig(null);
    }
  }

  function wijzig(veld: Veld, waarde: string) {
    zetWaarden(huidig => ({ ...huidig, [veld]: waarde }));
    zetMelding("");
    zetFout("");
  }

  const velden: { veld: Veld; titel: string; uitleg: string }[] = [
    {
      veld: "werkafspraken",
      titel: "Werkafspraken",
      uitleg: "Afspraken over hoe de agent omgaat met inkomende e-mail, facturen, betalingen, bonnetjes, YouTube, X en overige streams. De categorieën staan als kopjes in het tekstveld. Bij opslaan verwerkt AI je wijziging automatisch in de volledige werkafspraken.",
    },
    {
      veld: "persoonlijkeDetails",
      titel: "Persoonlijke details",
      uitleg: "Context over jou, je omgeving, kennissen en relaties die de agent later kan gebruiken. Ook hier staan de categorieën als kopjes in het tekstveld.",
    },
  ];

  return <div className="space-y-5">
    <p className="px-1 text-[12px] leading-5 text-[var(--muted)]">
      De agent gebruikt deze afspraken en context bij het beoordelen van je e-mail en documenten. Hermes leest bovendien bij iedere opdracht al je actuele werkafspraken opnieuw.
    </p>
    {fout && <p role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[13px] text-[var(--danger)]">{fout}</p>}
    {velden.map(({ veld, titel, uitleg }) => <section key={veld} className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
      <div>
        <h2 className="text-[16px] font-semibold text-[var(--ink)]">{titel}</h2>
        <p className="mt-1 text-[12.5px] leading-5 text-[var(--muted)]">{uitleg}</p>
      </div>
      <label className="block">
        <span className="sr-only">{titel}</span>
        <textarea
          className={veldClass}
          rows={veld === "werkafspraken" ? 18 : 16}
          value={waarden[veld]}
          disabled={laden || bezig !== null}
          spellCheck
          aria-label={titel}
          onChange={event => wijzig(veld, event.target.value)}
        />
      </label>
      <div className="mt-3 flex items-center justify-between gap-3">
        <span role="status" className="text-[12.5px] text-[var(--muted)]">{melding}</span>
        <button type="button" className={knopClass} disabled={laden || bezig !== null}
          onClick={() => void opslaan(veld)}>
          {bezig === veld ? (veld === "werkafspraken" ? "AI verwerkt…" : "Opslaan…") : "Opslaan"}
        </button>
      </div>
    </section>)}
  </div>;
}
