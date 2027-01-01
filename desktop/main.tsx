import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@/app/globals.css";
import "./venster.css";
import { AppProvider } from "@/components/AppProvider";
import { AppShell } from "@/components/AppShell";
import { InboxProvider } from "@/components/AgentInbox";
import { ThemeKleur } from "@/components/ThemeKleur";
import { GlasFilters } from "@/components/kit/glas-filters";
import { TodayView } from "@/components/TodayView";
import { BewarenView } from "@/components/BewarenView";
import { HandledView } from "@/components/HandledView";
import { GemistView } from "@/components/GemistView";
import { ScanView } from "@/components/ScanView";
import { AgentView } from "@/components/AgentView";
import { InstellingenView } from "@/components/InstellingenView";
import { usePathname, useSearchParams } from "./navigatie";

const html = document.documentElement;
html.style.setProperty("--font-geist", '"Geist Variable"');
html.setAttribute("data-gskin-desktop", "");
html.classList.add("glas-safari");

function Pagina() {
  const pad = usePathname();
  const open = useSearchParams().get("open");
  const instellingen = pad === "/instellingen";
  const vorigePagina = useRef({ pad, open });
  useEffect(() => {
    if (!instellingen) vorigePagina.current = { pad, open };
  }, [instellingen, pad, open]);
  const pagina = instellingen ? vorigePagina.current : { pad, open };
  let inhoud;
  switch (pagina.pad) {
    case "/scan": inhoud = <ScanView />; break;
    case "/bewaren": inhoud = <BewarenView openId={pagina.open} />; break;
    case "/afgehandeld": inhoud = <HandledView openId={pagina.open} />; break;
    case "/gemist": inhoud = <GemistView />; break;
    case "/agent": inhoud = <AgentView />; break;
    case "/instellingen": inhoud = null; break;
    default: inhoud = <TodayView openId={pagina.open} kaartVerborgen={instellingen} />;
  }
  return <AppShell desktopInstellingen={instellingen ? <InstellingenView /> : null}
    desktopAchtergrondpad={pagina.pad}>{inhoud}</AppShell>;
}

type Verbinding = { status: "aangemeld" | "uitgelogd" | "offline"; sessie: boolean; bezig?: boolean; melding?: string };

function Desktop() {
  const [verbinding, zetVerbinding] = useState<Verbinding | null>(null);
  const [melding, zetMelding] = useState("");
  const [aanmelden, zetAanmelden] = useState(false);
  const laatst = useRef<Verbinding | null>(null);
  const pad = usePathname();
  useEffect(() => {
    let actief = true;
    let timer: ReturnType<typeof setTimeout>;
    async function controleer() {
      const antwoord = await fetch("/native/status", { cache: "no-store" }).then(r => r.json()).catch(() => ({
        status: "offline", sessie: Boolean(laatst.current?.sessie),
      })) as Verbinding;
      if (!actief) return;
      if (antwoord.status === "aangemeld" && (pad === "/login" || laatst.current?.status === "offline")) {
        window.location.replace(pad === "/login" ? "/" : window.location.href);
        return;
      }
      laatst.current = antwoord;
      zetVerbinding(antwoord);
      timer = setTimeout(controleer, antwoord.status === "aangemeld" ? 15000 : 1600);
    }
    void controleer();
    return () => { actief = false; clearTimeout(timer); };
  }, [pad]);

  if (verbinding?.sessie && pad !== "/login") return <>
    {verbinding.status === "offline" && <div role="status" className="fixed inset-x-0 bottom-0 z-[70] bg-[var(--card)] px-4 py-2 text-center text-sm">
      Gskin kan de server niet bereiken. Mail, agenda en synchronisatie zijn tijdelijk beperkt.
    </div>}
    <AppProvider desktop><InboxProvider><Pagina /></InboxProvider></AppProvider>
  </>;

  return <main className="grid min-h-screen place-items-center px-6">
    <div className="max-w-md space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-8">
      <img src="/icon-192.png" alt="" width="58" height="58" />
      <h1 className="text-3xl font-semibold">Gskin</h1>
      <p role="status">{!verbinding ? "Verbinding controleren…" :
        verbinding.status === "offline" ? "Gskin kan de server nu niet bereiken. Mail, agenda en synchronisatie zijn tijdelijk niet beschikbaar." :
        verbinding.bezig || aanmelden ? "Rond het aanmelden af in je browser en keer terug naar Gskin." :
        "Meld je aan met je bestaande Gskin-account."}</p>
      {(melding || verbinding?.melding) && <p role="alert">{melding || verbinding?.melding}</p>}
      {verbinding?.status !== "offline" && <button className="btn-primary px-4 py-2" type="button" disabled={!verbinding || aanmelden || verbinding.bezig}
        onClick={async () => {
          zetAanmelden(true);
          zetMelding("");
          try {
            const r = await fetch("/native/aanmelden", { method:"POST" });
            if (!r.ok) zetMelding((await r.json()).error ?? "Aanmelden kon niet starten.");
          } catch { zetMelding("De systeembrowser kon niet worden geopend."); }
          finally { zetAanmelden(false); }
        }}>Inloggen met Google</button>}
    </div>
  </main>;
}

createRoot(document.getElementById("root")!).render(<><ThemeKleur /><GlasFilters /><Desktop /></>);
