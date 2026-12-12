"use client";
import { useEffect, useState } from "react";
import { focusNamen, type FocusKeuze, type MailVoorkeur } from "@/lib/agent/mail-voorkeur";

export async function wijzig(body: object) {
  const respons = await fetch("/api/mail-voorkeuren", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await respons.json();
  if (!respons.ok) throw new Error(data.error ?? "Wijzigen is mislukt.");
  return data;
}

function Keuze({ waarde, onChange, disabled }: { waarde: FocusKeuze; onChange: (waarde: FocusKeuze) => void; disabled?: boolean }) {
  return <select value={waarde} disabled={disabled} onChange={event => onChange(event.target.value as FocusKeuze)}>
    {Object.entries(focusNamen).map(([id, naam]) => <option key={id} value={id}>{naam}</option>)}
  </select>;
}

export function MailVoorkeuren() {
  const [regels, setRegels] = useState<MailVoorkeur[] | null>(null);
  const [fout, setFout] = useState("");
  const [bezig, setBezig] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/mail-voorkeuren", { signal: controller.signal }).then(async respons => {
      if (!respons.ok) throw new Error();
      setRegels((await respons.json()).voorkeuren);
    }).catch(() => { if (!controller.signal.aborted) setFout("Voorkeuren konden niet worden geladen."); });
    return () => controller.abort();
  }, []);
  const opslaan = async (body: object) => {
    setBezig(true);
    setFout("");
    try { setRegels((await wijzig(body)).voorkeuren); }
    catch (error) { setFout(error instanceof Error ? error.message : "Wijzigen is mislukt."); }
    finally { setBezig(false); }
  };
  return <section className="gskin-mailgeheugen">
    {regels?.length === 0 && <p>Geen regels voor de indeling in focustabs.</p>}
    {regels?.map(regel => <div key={regel.id}>
      <label>{regel.soort} · {regel.afzender ?? "alle afzenders"}{" "}
        <Keuze waarde={regel.keuze} disabled={bezig} onChange={keuze => void opslaan({ actie: "bewerk", regel: { ...regel, keuze } })} />
      </label>{" "}
      <button type="button" disabled={bezig} onClick={() => void opslaan({ actie: "verwijder", id: regel.id })}>Verwijderen</button>
    </div>)}
    {fout && <p role="alert">{fout}</p>}
  </section>;
}
