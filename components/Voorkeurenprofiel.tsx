"use client";

import { useEffect, useState } from "react";
import type { MediaProfiel, ProfielSleutel, Voorkeurenprofiel } from "@/lib/agent/mail-voorkeur";
import { wijzig } from "./MailGeheugen";

const profielGewijzigd = "gskin:voorkeuren-gewijzigd";

export function useVoorkeurenprofiel(actief = true, syncNonce = 0) {
  const [media, zetMedia] = useState<MediaProfiel | null>(null);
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
          zetMedia(data.media);
          zetFout("");
        }
      }).catch(() => {
        if (!controller.signal.aborted) zetFout("Voorkeuren konden niet worden geladen.");
      });
    }
    lees();
    window.addEventListener(profielGewijzigd, lees);
    return () => {
      aanvraag?.abort();
      window.removeEventListener(profielGewijzigd, lees);
    };
  }, [actief, syncNonce]);
  return { profiel, zetProfiel, media, fout };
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
  const { profiel, zetProfiel, media, fout } = useVoorkeurenprofiel();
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
    {media && <MediaInteresses profiel={media}/>}
    {keuzes.map(({ sleutel, titel, label, uitleg }) => <fieldset key={sleutel} className="px-4 py-3">
      <legend className="font-medium">{titel}</legend>
      <label>
        <input type="checkbox" checked={profiel?.[sleutel] ?? false} disabled={!profiel || bezig}
          aria-describedby={sleutel + "-uitleg"} onChange={event => void opslaan(sleutel, event.target.checked)} />
        {" "}{label}
      </label>
      <p id={sleutel + "-uitleg"} className="text-sm text-[var(--muted)]">{uitleg}</p>
    </fieldset>)}
    <p role="status">{status || (!profiel && !fout ? "Voorkeuren laden…" : "")}</p>
    {(opslagFout || fout) && <p role="alert">{opslagFout || fout}</p>}
  </section>;
}

function MediaInteresses({profiel}:{profiel:MediaProfiel}) {
  const [status,meld]=useState("");
  const [bezig,start]=useState(false);
  return <form className="space-y-3 px-4 py-3" onSubmit={async e=>{
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    const lijst=(key:string)=>Array.from(new Set(String(data.get(key)??"").split(/[,;\n]/).map(s=>s.trim()).filter(Boolean)));
    const xAccounts=lijst("xAccounts").map(s=>s.replace(/^@/,""));
    if(xAccounts.length>15 || xAccounts.some(s=>!/^[A-Za-z0-9_]{1,15}$/.test(s))) {
      meld("Vul maximaal 15 geldige X-accountnamen in.");return;
    }
    const media={volgen:lijst("volgen"),vermijden:lijst("vermijden"),xAccounts};
    if(Object.values(media).some(a=>a.length>20 || a.some(t=>t.length>80))) {
      meld("Gebruik per veld maximaal 20 onderwerpen van hoogstens 80 tekens.");return;
    }
    start(true);
    try {
      await wijzig({actie:"media",media});
      window.dispatchEvent(new Event(profielGewijzigd));
      meld("Media-interesses opgeslagen.");
    } catch {meld("Opslaan mislukt. Probeer het opnieuw.");}
    finally {start(false);}
  }}>
    <h3 className="font-medium">Media-interesses</h3>
    <p className="text-sm text-[var(--muted)]">De lokale agent kiest artikelen uit je feeds. Scheid onderwerpen met een komma.</p>
    {(["volgen","vermijden"] as const).map(key=><label key={key} className="block text-sm">
      {key==="volgen"?"Dit volg ik graag":"Dit sla ik liever over"}
      <textarea name={key} rows={2} defaultValue={profiel[key].join(", ")} onChange={()=>meld("")}
        placeholder={key==="volgen"?"Bijvoorbeeld muziek, lokaal nieuws, technologie":"Bijvoorbeeld showbizz, voetbal"}
        className="mt-1 block w-full rounded-xl border border-[var(--line)] bg-[var(--card)] p-3 text-[var(--ink)]"/>
    </label>)}
    <label className="block text-sm">X-accounts voor Nieuws
      <input name="xAccounts" defaultValue={profiel.xAccounts?.map(s=>"@"+s).join(", ")} placeholder="@account, @anderaccount"
        className="mt-1 block w-full rounded-xl border border-[var(--line)] bg-[var(--card)] p-3" onChange={()=>meld("")}/>
    </label>
    <p className="text-sm text-[var(--muted)]">Alleen de opgegeven accountnamen worden bij handmatig ophalen naar X gestuurd. Hiervoor is een betaalde API-koppeling nodig.</p>
    <button disabled={bezig} type="submit" className="glass-chip focus-ring rounded-full px-4 py-2 text-sm">{bezig?"Opslaan…":"Interesses opslaan"}</button>
    <p role="status">{status}</p>
  </form>;
}
