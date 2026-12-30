"use client";

import { useCallback, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform, type MotionStyle } from "framer-motion";
import { GskinEmptyCanvas } from "./GskinEmptyCanvas";
import { Archive, CircleAlert, Info, Euro, Pause, Play, Reply } from "lucide-react";
import { leesSpreektekst, spreektekstInvoer } from "@/lib/agent/spreektekst";
import { hermesActief, leesHermesReactie, maakHermesSnapshot, vraagHermes, zetHermesSnapshot } from "@/lib/sam-hermes";
import { SAM_KARAKTER_GEWIJZIGD, leesSamKarakter } from "@/lib/sam-karakter";
import { actieBriefjeBasis, actieMededeling, geldigeActieSpraak, herstelSamBriefjeRol, leesActieBriefje, volgendeActieBriefje } from "@/lib/sam-actiebriefing";
import type { VoorbereideSamBoodschap } from "@/lib/sam-stem";
import { leesSamReactie } from "@/lib/agent/spreektekst";
import { formuleerSamReactie, samMailFeiten, type SamContext } from "@/lib/sam-reactie";
import { annuleerAllesAfgehandeldMelding, speelAllesAfgehandeldMelding } from "@/lib/sam-melding";
import { GskinBriefingSpraak, leesGehoordeMededelingen } from "./GskinBriefingSpraak";
import { NavIcon } from "./nav-iconen";
import { MediaLijst, FeedKaart } from "./MediaLijst";
import { XReplies, XTimeline } from "./XTimeline";
import { XLogo } from "./XLogo";
import { XDM, XDMProvider, useXDM } from "./XDM";

import { XTweetPreview } from "./XTweetPreview";
import { useXBookmarks } from "./useXBookmarks";

import { nieuwsDatum, type Artikel } from "@/lib/media";
import { broncacheSleutel, schrijfBroncache } from "@/lib/broncache";
import { ThuisPaneel } from "./ThuisPaneel";
import { useThuisVerbinding, type ThuisVerbinding } from "@/lib/thuis-verbinding";
import { useHueDebugAan } from "@/lib/hue/debug";

const LEGE_THUIS_VERBINDING: ThuisVerbinding = { hue: false, sonos: false, lampen: [] };
import { NieuwsKop } from "./NieuwsKop";
import { atelierActietitel, deadlineLabel, Panel } from "./AtelierList";
import { useInbox } from "./AgentInbox";
import { useApp } from "./AppProvider";
import type { Task } from "@/lib/tasks/types";
import { dagContext, dagMededelingen, nieuwsItems, nieuwsbron, dagBriefing } from "@/lib/agent/dagbriefing";
import { briefingDatum, factuurVoorVandaag, puntenVoorDagbriefing } from "@/lib/agent/briefing-vandaag";
import { overigeMailgroepen } from "@/lib/agent/overig";
import type { Kijkmodus } from "@/lib/youtube-leren";
import { leesYoutubeLive, zetYoutubeLive } from "@/lib/youtube-live";
import { meldLokaalKijkmoment } from "@/lib/youtube-historie";
import { leesOntdekking } from "@/lib/youtube-hermes";

type NieuwsModus = "persoonlijk" | "x" | "replies" | "dm";
type DeclarerenModus = "declaraties" | "zorg";
import {
  aandachtspunten, datumVooruitzicht,
  type Aandachtspunt,
} from "@/lib/agent/vooruitzicht";
import { GskinFocusdashboard, type FocusActie } from "./GskinFocusdashboard";
import {FocusNotitieDocument,noteActie,useFocusNotities,useFocusNotitieArchief} from "./FocusNotities";
import { FocusKaart } from "@/components/FocusKaart";
import {webKaartToegestaan} from "@/lib/gev/kaart-platform";
import { modelInvoer, vraagLokaalMetStatus, engines, type Engine, type LokaalAntwoord } from "@/lib/agent/lokaal-vooruitzicht";
import type { Voorkeurenprofiel } from "@/lib/agent/mail-voorkeur";
import { PERSOONLIJKE_INSTRUCTIES_GEWIJZIGD, type PersoonlijkeInstructies } from "@/lib/persoonlijke-instructies";
import type { MailAssessment } from "@/lib/agent/types";
import { netteTitel } from "@/lib/schrijfregel";
import { postitAfzenderNaam } from "@/lib/persoonsnaam";
import { zonderBedrijfsvorm } from "@/lib/adres";
import { GskinMailDocument, useGskinDocumentvel } from "./GskinDocumentvel";
import { MailLijnIcoon } from "./gskin-lijn-iconen";
import {
  gebruikVideoStatus, schakelLosVenster, zetLosseModus, leesLosseModus, speeltInLosVenster,
  meldVideoStatus, wisAfspelendeVideo,
} from "@/lib/video-status";
import {
  gebruikXVideoStatus, meldXPopoutStatus, wisXPopout, wisXVideo, wisselXVideo,
} from "@/lib/x-video-status";

/** Het icoon uit het notificatiecentrum, hergebruikt en groter op de kaart. */
function MailTypeIcoon({ item }: { item: MailAssessment }) {
  // Zelfde onderscheid als Enveloppe in het notificatiecentrum: een gescande
  // factuur krijgt het scan-icoon, de rest de gesloten enveloppe.
  return item.source === "scan"
    ? <NavIcon name="scan" active={false} size={30} stroke={1.5} />
    : <NavIcon name="mail" active size={30} stroke={1.5} />;
}

function titelDeadline(item: MailAssessment, termijn?: string) {
  return atelierActietitel(item) === "Waarschuwing" ? "Vandaag" : termijn ? deadlineLabel(termijn) : "";
}

function Uitklapper({ opDatum, overzicht, item, inline, nieuws, gebruikOnderwerp, geenIcoon, lijnIcoon }: {
  opDatum?:(id:string,tijd:number)=>void; overzicht?:string; item: MailAssessment; inline?: {open:boolean; wissel:()=>void}; nieuws?: boolean; gebruikOnderwerp?: boolean; geenIcoon?: boolean; lijnIcoon?: boolean;
}) {
  const documentvel = useGskinDocumentvel();
  const inDocumentvel = !!documentvel;
  const sleutel = (nieuws || lijnIcoon || overzicht ? "postvak:" : "klaargezet:")+item.conversationId;
  const open = inDocumentvel ? documentvel.sleutel === sleutel : inline?.open ?? false;
  const actieDialoog = useRef<HTMLDialogElement>(null);
  const inbox = useInbox();
  const punt = useContext(Context).find(p => p.item.conversationId === item.conversationId);
  const termijn = punt?.termijn ?? item.invoice?.dueDate ?? item.deadline ?? undefined;
  const deadlineTekst = titelDeadline(item, termijn);
  const deadlineDringend = deadlineTekst === "Vandaag" || deadlineTekst === "Binnen 1 dag" || deadlineTekst.endsWith("te laat");
  const nieuweMail = inbox.unreadIds.includes(item.conversationId);
  const context = { van: item.from, fromEmail: item.fromEmail };
  const factuur = item.invoice;
  const onderwerp = factuur?.paymentRequest
    ? item.subject
    : netteTitel(gebruikOnderwerp ? item.subject : item.shortSubject || item.subject, context);
  const titel = gebruikOnderwerp ? onderwerp : atelierActietitel(item);
  const partij = zonderBedrijfsvorm(inline ? item.from : factuur?.supplier || item.from);
  const nummer = factuur?.invoiceNumber;
  // Regeldetails (bijvoorbeeld een behandeling) horen alleen in het document.
  const bonnummer = item.bonnetje?.bonnummer;
  const toelichting = gebruikOnderwerp ? "" : item.bonnetje && !inline
    ? bonnummer ? "Bonnetje " + bonnummer : "Bonnetje"
    : factuur && !factuur.paymentRequest && !inline
      ? nummer ? "Factuur " + nummer : "Factuur"
      : onderwerp !== titel && onderwerp !== partij ? onderwerp : "";
  const bedrag = factuur?.amount != null && Number.isFinite(factuur.amount)
    ? factuur.amount.toLocaleString("nl-NL", {style:"currency", currency:/^[A-Z]{3}$/.test(factuur.currency ?? "") ? factuur.currency! : "EUR"})
    : "";
  // In de contextlijst (lijnIcoon) staat het type-icoon klein op de eerste
  // regel; dan geen groot kaart-icoon meer.
  const metIcoon = !inline && !nieuws && !geenIcoon && !lijnIcoon;
  if (inDocumentvel && (nieuws || lijnIcoon || overzicht)) {
    const kop = overzicht ? (nummer || bonnummer ? toelichting : factuur?.reference || item.subject)
      : nieuws || gebruikOnderwerp ? onderwerp : titel;
    const bron = overzicht ? zonderBedrijfsvorm(item.bonnetje?.bedrijfsnaam || partij) : zonderBedrijfsvorm(item.from);
    return <button type="button" className="post-rij" aria-expanded={open} aria-haspopup="dialog"
      data-gskin-document-bron="" onClick={event=>{
        if (!open && nieuweMail) inbox.openNewItem(item);
        documentvel.open(event,{sleutel,titel:kop,inhoud:<GskinMailDocument item={item}/>});
      }}>
      {nieuws ? <NieuwsKop item={item} nieuweMail={nieuweMail} opDatum={opDatum}/> : <>
        <span className="post-tekst"><small>{lijnIcoon && <MailLijnIcoon item={item} nieuweMail={nieuweMail}/>}{bron}
          {inline && Number.isFinite(Date.parse(item.receivedAt)) && nieuwsDatum(Date.parse(item.receivedAt))}</small>
          {kop}
          {!overzicht && toelichting && toelichting!==kop && <span className="post-extra">{toelichting}</span>}
        </span>
        {overzicht && <span className="post-bedrag">{overzicht}</span>}
      </>}
    </button>;
  }
  return <div className="gskin2-uitklapper gskin2-mailkaart" data-open={open}>
    <button className={"gskin2-actie focus-ring" + (metIcoon ? " gskin2-actie-met-icoon" : "")} type="button"
      aria-expanded={open} aria-haspopup={inDocumentvel ? "dialog" : undefined}
      data-gskin-document-bron={inDocumentvel ? "" : undefined}
      onClick={event => {
        if (!open && nieuweMail) inbox.openNewItem(item);
        if (inDocumentvel) documentvel.open(event, { sleutel, titel: nieuws ? onderwerp : titel, inhoud: <GskinMailDocument item={item} /> });
        else if (inline) inline.wissel();
        else actieDialoog.current?.showModal();
      }}>
      {nieuws ? <NieuwsKop key={item.counterpartyMessageId || item.sourceMessageId} item={item} nieuweMail={nieuweMail}/> : <>
        {metIcoon && <span className="gskin2-kaart-icoon"><MailTypeIcoon item={item}/></span>}
        <span className="gskin2-kaart-regel">
          <span className="gskin2-koptekst">
            <small>{lijnIcoon && <MailLijnIcoon item={item} nieuweMail={!!inline && nieuweMail}/>}
              {partij}{inline && lijnIcoon && nieuwsDatum(Date.parse(item.receivedAt))}</small>
            <span>{titel}</span>
            {toelichting && <small>{toelichting}</small>}
          </span>
          {!inline && <span className="gskin2-termijn">
            {bedrag && !titel.includes("€") && <b>{bedrag}</b>}
          </span>}
        </span>
        {!inline && !geenIcoon && item.declaration !== "pending" && deadlineTekst && <time className={`gskin2-datum-pil${deadlineDringend ? " atelier-late" : ""}`} dateTime={termijn}>{deadlineTekst}</time>}
      </>}
    </button>
    {inline && !inDocumentvel ? (
      <AnimatePresence initial={false}>
        {open && <motion.div key="detail" initial={{height:0}} animate={{height:"auto"}} exit={{height:0}}
          transition={{duration:0.24,ease:"easeInOut"}} style={{overflow:"hidden"}}>
          <Panel inline bijlagenBekijken item={item} onUpdate={inbox.updateItem} onRemove={inbox.removeItem} onTerug={inbox.herstelItem} onFout={inbox.setNotice}/>
        </motion.div>}
      </AnimatePresence>
    ) : null}
    {!inline && !inDocumentvel ? (
      <dialog ref={actieDialoog} className="komend-detail" aria-label={item.from}
        onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
        <div>
          <Panel inline item={item} onUpdate={inbox.updateItem} onRemove={inbox.removeItem} onTerug={inbox.herstelItem} onFout={inbox.setNotice}/>
        </div>
      </dialog>
    ) : null}
  </div>;
}

const Context = createContext<Aandachtspunt[]>([]);
function Actiegroep({ groep }: { groep: Aandachtspunt[] }) {
  if (groep.length === 1) return <Uitklapper item={groep[0].item}/>;
  const factuur = groep[0].item.invoice!;
  const totaal = groep.reduce((som,p) => som + p.item.invoice!.amount!, 0);
  return <div className="gskin2-bundel">
    <strong>{factuur.supplier} · {datumVooruitzicht(factuur.dueDate!)} · {totaal.toLocaleString("nl-NL", {style:"currency", currency:factuur.currency})}</strong>
    {groep.map(p => <Uitklapper key={p.item.conversationId} item={p.item}/>)}
  </div>;
}

const cacheNaam = "gskin2-dag-v10";
type Herkomst = "sessie" | "gedeeld" | "lokaal" | "wolk";
type Antwoord = LokaalAntwoord & { uitCache: boolean; herkomst: Herkomst };
const lopend = new Map<string, Promise<Antwoord>>();

const vandaagDag = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
type GedeeldeBriefing = { dag: string; engine: string; bijgewerkt: string; waarde: unknown };
// Eén keer per pagina laden: de briefing die de Mac lokaal heeft gemaakt.
let gedeeldeBriefing: Promise<GedeeldeBriefing | null> | null = null;
function laadGedeeldeBriefing() {
  gedeeldeBriefing ??= fetch("/api/dagbriefing", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => (data ?? null))
    .catch(() => null);
  return gedeeldeBriefing;
}

async function leesOfGenereer(sleutel: string, invoer: string, engine: Engine, hermes: boolean, geldig: (waarde: unknown) => boolean): Promise<Antwoord> {
  let hash: string | undefined;
  try {
    sessionStorage.removeItem("gskin2-lokaal-v4");
    sessionStorage.removeItem("gskin2-lokaal-v3");
    sessionStorage.removeItem("gskin2-lokaal-v2");
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sleutel));
    hash = Array.from(new Uint8Array(bytes)).join("-");
    const bewaard = JSON.parse(sessionStorage.getItem(cacheNaam) ?? "null");
    if (bewaard?.hash === hash && geldig(bewaard.waarde)) {
      return { waarde: bewaard.waarde, uitCache: true, herkomst: "sessie" };
    }
  } catch {
    // De browser kan opslag uitschakelen.
  }
  const gedeeld = hermes ? null : await laadGedeeldeBriefing();
  if (hermesActief() !== hermes) return {waarde:null,reden:"AI-route gewijzigd",uitCache:false,herkomst:"lokaal"};
  const antwoord = await vraagLokaalMetStatus(engine, invoer);
  if (hermesActief() !== hermes) return {waarde:null,reden:"AI-route gewijzigd",uitCache:false,herkomst:"lokaal"};
  if (antwoord.waarde != null && geldig(antwoord.waarde)) {
    try {
      sessionStorage.setItem(cacheNaam, JSON.stringify({ hash, waarde: antwoord.waarde }));
    } catch {
      // De huidige weergave werkt ook zonder cache.
    }
    // Delen met andere apparaten (de telefoon leest dit zonder lokale AI).
    void fetch("/api/dagbriefing", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dag: vandaagDag(), engine: hermes ? "hermes" : engine, bijgewerkt: new Date().toISOString(), waarde: antwoord.waarde }),
    }).catch(() => undefined);
    return { ...antwoord, uitCache: false, herkomst: "lokaal" };
  }
  // Bij Hermes aan nooit onzichtbaar terugschakelen naar de oude AI- of cloudroute.
  if (hermes) return { ...antwoord, uitCache: false, herkomst: "lokaal" };
  // Geen lokale engine bereikbaar (bijv. telefoon): gebruik de briefing van de Mac.
  const mac = typeof document !== "undefined" && document.documentElement.hasAttribute("data-gskin-desktop");
  if (gedeeld && !(mac && gedeeld.engine === "hermes") && gedeeld.dag === vandaagDag() && geldig(gedeeld.waarde)) {
    return { waarde: gedeeld.waarde, uitCache: true, herkomst: "gedeeld" };
  }
  // Ook zonder Mac moet Klaargezet blijven werken: dezelfde opdracht via de
  // cloudprovider in de instellingen. Klein verzoek; de client valideert het
  // antwoord met dezelfde briefingregels.
  try {
    const wolk = await fetch("/api/dagbriefing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoer, dag: vandaagDag() }),
    }).then(response => (response.ok ? response.json() : null));
    if (wolk?.waarde && geldig(wolk.waarde)) {
      try {
        sessionStorage.setItem(cacheNaam, JSON.stringify({ hash, waarde: wolk.waarde }));
      } catch {
        // De huidige weergave werkt ook zonder cache.
      }
      void fetch("/api/dagbriefing", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dag: vandaagDag(), engine: "wolk", bijgewerkt: new Date().toISOString(), waarde: wolk.waarde }),
      }).catch(() => undefined);
      return { waarde: wolk.waarde, uitCache: false, herkomst: "wolk" };
    }
  } catch {
    // Geen bereik of geen provider: de deterministische terugval blijft.
  }
  return { ...antwoord, uitCache: false, herkomst: "lokaal" };
}

export function useVooruitzicht(punten: Aandachtspunt[], reden: string | undefined, profiel: Voorkeurenprofiel | null, klok: number, engine: Engine, taken: Task[], items: MailAssessment[], takenBeschikbaar = true) {
  const { brief, account, settings, desktop, calendarError, ready } = useApp();
  const hermes = desktop && settings.hermesAan;
  const dashboard = useMemo(() => dagContext(brief.events, brief.tomorrowEvents ?? [], taken, items, klok), [brief, taken, items, klok]);
  useEffect(() => {
    if (!desktop || !account?.email) { zetHermesSnapshot(undefined, undefined); return; }
    // Alleen compacte, al beschikbare Focus-feiten; geen mailbody, tokens, IBAN of bijlagen.
    zetHermesSnapshot(account.email, maakHermesSnapshot(dashboard.dag,items,brief.events,taken,{agenda:ready&&!calendarError,taken:takenBeschikbaar,morgen:brief.tomorrowEvents}));
    return () => zetHermesSnapshot(undefined, undefined);
  }, [desktop, account?.email, items, taken, brief, dashboard.dag, klok, takenBeschikbaar, ready, calendarError]);
  const [instructies, zetInstructies] = useState<PersoonlijkeInstructies | null>(null);
  useEffect(() => {
    let controller:AbortController|undefined;
    const laad=()=>{
      controller?.abort();const c=new AbortController();controller=c;
      fetch("/api/persoonlijke-instructies", {cache:"no-store",signal:c.signal})
        .then(r => r.ok ? r.json() : null)
        .then(data => {
          if (!c.signal.aborted && data && typeof data.werkafspraken === "string") {
            zetInstructies({ werkafspraken: data.werkafspraken, persoonlijkeDetails: typeof data.persoonlijkeDetails === "string" ? data.persoonlijkeDetails : "" });
          }
        }).catch(() => undefined);
    };
    laad();window.addEventListener(PERSOONLIJKE_INSTRUCTIES_GEWIJZIGD,laad);
    return () => {controller?.abort();window.removeEventListener(PERSOONLIJKE_INSTRUCTIES_GEWIJZIGD,laad);};
  }, [account?.email]);
  // Het model sorteert Klaargezet. De ballon gebruikt de agenda en bezorgingen lokaal.
  const invoer = useMemo(() => JSON.stringify({
    ...JSON.parse(modelInvoer(punten, new Date(klok), profiel)),
    ...(instructies ? { werkafspraken: instructies.werkafspraken, persoonlijkeDetails: instructies.persoonlijkeDetails } : {}),
    dashboard: { vandaag: [], morgen: [], nieuws: [], bezorging: [] },
  }), [punten, klok, profiel, instructies]);
  const sleutel = !reden && punten.length ? JSON.stringify([
    engine, hermes, account?.email, profiel, invoer, punten.map(({ item }) => [item.conversationId, item.sourceMessageId, item.invoice?.paymentStatus]),
  ]) : "";
  const [antwoord, zetAntwoord] = useState<{ sleutel: string; resultaat: Antwoord } | null>(null);
  useEffect(() => {
    if (!sleutel) return;
    let actief = true;
    let aanvraag = lopend.get(sleutel);
    if (!aanvraag) {
      aanvraag = leesOfGenereer(sleutel, invoer, engine, hermes, waarde =>
        Boolean(waarde && dagBriefing(punten, dashboard, new Date(klok), waarde))).finally(() => lopend.delete(sleutel));
      lopend.set(sleutel, aanvraag);
    }
    void aanvraag.then(resultaat => {
      if (actief) zetAntwoord({ sleutel, resultaat });
    });
    return () => { actief = false; };
  }, [sleutel, invoer, engine, hermes, punten, klok, dashboard]);

  const resultaat = antwoord?.sleutel === sleutel ? antwoord.resultaat : undefined;
  const lokaal = resultaat?.waarde != null && dagBriefing(punten, dashboard, new Date(klok), resultaat.waarde);
  return {
    plan: lokaal || dagBriefing(punten, dashboard, new Date(klok)),
    dashboard,
    route: lokaal ? resultaat.herkomst === "gedeeld" ? "gedeeld" : resultaat.uitCache ? "cache" : "lokaal" : "terugval",
    reden: lokaal ? undefined : resultaat?.reden ?? (resultaat ? "Modeluitvoer voldeed niet aan de briefingregels" :
      reden ?? (sleutel ? "Lokale briefing wordt opgehaald" : "Geen aandachtspunten")),
  };
}

type BriefingGeheugen = { gezien: string[]; dag?: string; overgeslagen: string[] };

function leesBriefingGeheugen(sleutel: string): BriefingGeheugen {
  try {
    const data = JSON.parse(localStorage.getItem(sleutel) ?? "null");
    if (data && Array.isArray(data.gezien) && Array.isArray(data.overgeslagen)) return data;
  } catch { /* Opslag kan uitgeschakeld zijn. */ }
  return { gezien: [], overgeslagen: [] };
}

function BriefBubble({ punten, dashboard, klok, account, acties, bevestigd }: {
  punten: Aandachtspunt[]; dashboard: ReturnType<typeof dagContext>; klok: number; account: string; acties: FocusActie[]; bevestigd: boolean;
}) {
  const sleutel = "gskin2-briefing-gezien:" + account.trim().toLowerCase();
  const { desktop, settings } = useApp();
  const [geheugen, zetGeheugen] = useState(() => leesBriefingGeheugen(sleutel));
  const [oudeMelding] = useState<{ dag: string; tekst: string } | null>(() => {
    try {
      const vorigeSleutel = "gskin2-brief-weg";
      const tekst = localStorage.getItem(vorigeSleutel);
      if (tekst) return { dag: dashboard.dag, tekst };
      return JSON.parse(localStorage.getItem(sleutel + ":vorige") ?? "null");
    } catch { return null; }
  });
  const ballonRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (oudeMelding) {
      try {
        localStorage.setItem(sleutel + ":vorige", JSON.stringify(oudeMelding));
        localStorage.removeItem("gskin2-brief-weg");
      } catch {}
    }
    const lees = (event: StorageEvent) => {
      if (event.key === sleutel) zetGeheugen(leesBriefingGeheugen(sleutel));
    };
    window.addEventListener("storage", lees);
    return () => window.removeEventListener("storage", lees);
  }, [sleutel, oudeMelding]);
  const [karakter, zetKarakter] = useState(leesSamKarakter);
  const [afsprakenVersie,zetAfsprakenVersie]=useState(0);
  useEffect(()=>{
    const gewijzigd=()=>zetAfsprakenVersie(v=>v+1);
    window.addEventListener(PERSOONLIJKE_INSTRUCTIES_GEWIJZIGD,gewijzigd);
    return()=>window.removeEventListener(PERSOONLIJKE_INSTRUCTIES_GEWIJZIGD,gewijzigd);
  },[]);
  useEffect(() => {
    const lees = () => zetKarakter(leesSamKarakter());
    window.addEventListener(SAM_KARAKTER_GEWIJZIGD, lees);
    window.addEventListener("storage", lees);
    return () => {
      window.removeEventListener(SAM_KARAKTER_GEWIJZIGD, lees);
      window.removeEventListener("storage", lees);
    };
  }, []);
  const bekendeSleutels = new Set([...geheugen.gezien, ...(geheugen.dag === dashboard.dag ? geheugen.overgeslagen : []), ...(desktop ? leesGehoordeMededelingen(account) : [])]);
  const inbox = useInbox();
  const briefingPunten = puntenVoorDagbriefing(punten,dashboard.dag);
  // Een nieuw actiebericht krijgt nog steeds een eigen melding, maar een factuur
  // met een latere betaaltermijn hoort niet in de dagbriefing of haar cue.
  const actiePunten = punten.filter(p=>factuurVoorVandaag(p.item,dashboard.dag,p.termijn));
  const briefingActies = acties.filter(a=>briefingPunten.some(p=>a.sleutel==="mail:"+p.item.conversationId));
  const herinneringen = new Set(acties.map(actie => actie.sleutel));
  const ongelezenIds = new Set(inbox.ongelezenIds);
  const ongelezen = inbox.items.filter(item => ongelezenIds.has(item.conversationId) &&
    !herinneringen.has("mail:" + item.conversationId) && !item.archivedAt && !item.savedAt &&
    !item.handledAt && !item.handledByUser && !item.shipment && !item.purchase && !item.payment && factuurVoorVandaag(item,dashboard.dag) && (briefingDatum(item.deadline)??dashboard.dag)<=dashboard.dag)
    .sort((a,b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
  const leesSleutel = (item: MailAssessment) => JSON.stringify(["ongelezen", item.sourceMessageId || item.conversationId]);
  const leesTekst = (berichten: MailAssessment[]) => {
    if (!berichten.length) return "";
    const alleNamen = [...new Set(berichten.map(nieuwsbron))];
    const bronnen = new Intl.ListFormat("nl-NL", { type: "conjunction" }).format(alleNamen.slice(0, 3));
    const aantal = berichten.length === 1 ? "een ongelezen bericht" : berichten.length + " ongelezen berichten";
    return (briefingActies.length ? "Je hebt ook nog" : "Ik heb even niks urgents voor je, maar je hebt wel") +
      " " + aantal + (bronnen ? " van " + (alleNamen.length > 3 ? "onder andere " : "") + bronnen : "") +
      ". Misschien wil je " + (berichten.length === 1 ? "dat" : "die") + " even lezen?";
  };

  const aanbod = dagMededelingen(punten, dashboard, new Date(klok), bekendeSleutels);
  const nieuwTeLezen = ongelezen.filter(item => !bekendeSleutels.has(leesSleutel(item)) &&
    !aanbod.some(m => m.sleutels.includes(JSON.stringify(["waarschuwing", item.sourceMessageId || item.conversationId]))));
  if (nieuwTeLezen.length) aanbod.push({ sleutels: nieuwTeLezen.map(leesSleutel), tekst: leesTekst(nieuwTeLezen) });
  const oudeZinnen = oudeMelding?.dag === dashboard.dag ? oudeMelding.tekst.split(/(?<=[.!?])\s+/) : [];
  // De kaart is de bron van waarheid, niet de generieke dagmededelingen (die alleen urgente punten bevatten).
  const nieuwBriefje=desktop&&bevestigd?volgendeActieBriefje(acties,actiePunten,bekendeSleutels):undefined;
  const zichtbarePostits=new Set(acties.map(a=>a.sleutel));
  const isPostitMelding=(m:typeof aanbod[number])=>m.sleutels.some(s=>{try{const [soort,id]=JSON.parse(s);return soort==="mail"&&zichtbarePostits.has("mail:"+id);}catch{return false;}});
  const getoond = nieuwBriefje ? [actieMededeling(nieuwBriefje)] : aanbod.filter(m => (!desktop||!isPostitMelding(m))&&!oudeZinnen.includes(m.tekst.split(/(?<=[.!?])\s+/)[0])).slice(0, 2);
  const terugval = getoond.map(m => m.tekst).join(" ");
  const openBriefjesTekst = briefingActies.length ? `Ik heb ${briefingActies.length === 1 ? "een briefje" : `${briefingActies.length} briefjes`} voor je klaargelegd. ${briefingActies[0].detail ? `Van ${briefingActies[0].detail}: ` : ""}${briefingActies[0].titel}.` : "";
  const dagscope=JSON.stringify([dashboard.dag,dashboard.vandaag.map(e=>e.sleutel),briefingActies.map(a=>[a.sleutel,a.titel])]);
  const berichtSleutel = bevestigd && getoond.length ? JSON.stringify([account, dashboard.dag, getoond.flatMap(m => m.sleutels)]) : undefined;
  const invoer = spreektekstInvoer(getoond, karakter);
  // Bereid uitsluitend de feiten voor; spraak wordt pas bij de klik gemaakt.
  const engine = desktop ? "ollama" : settings.lokaleEngine;
  const hermes = desktop && settings.hermesAan;
  const inhoudSleutel = JSON.stringify([dashboard.dag, getoond.map(m => m.sleutels), invoer]);
  const schrijfSleutel = JSON.stringify([account,engine,hermes,afsprakenVersie,inhoudSleutel,dagscope,nieuwBriefje?actieBriefjeBasis(nieuwBriefje):null]);
  const cache = useRef(new Map<string, string>());
  const [geschreven, zetGeschreven] = useState<{ sleutel: string; tekst: string }>();
  const [voorleestekst, zetVoorleestekst] = useState<{ sleutel: string; tekst: string } | null>(null);
  const voorbereidingsSleutel=schrijfSleutel;
  const [voorbereid,zetVoorbereid]=useState<{sleutel:string;audio:VoorbereideSamBoodschap} | null>(null);
  const voorbereiding=useRef<{sleutel:string;belofte:Promise<VoorbereideSamBoodschap|null>;afgerond:boolean;opnieuw:()=>Promise<VoorbereideSamBoodschap|null>}|null>(null);
  const [stilVoorbereid,zetStilVoorbereid]=useState("");
  const klaarAudio=desktop&&bevestigd&&voorbereid?.sleutel===voorbereidingsSleutel?voorbereid.audio:undefined;
  const nieuw = desktop ? klaarAudio?.tekst??"" : settings.skin === "gskin2" && voorleestekst?.sleutel === inhoudSleutel ? voorleestekst.tekst
    : geschreven?.sleutel === schrijfSleutel ? geschreven.tekst : terugval;
  useEffect(()=>{
    if(!desktop||settings.skin!=="gskin2"||!bevestigd||!invoer){voorbereiding.current=null;return;}
    const controller=new AbortController();let timer:number|undefined;
    const wacht=(ms:number)=>new Promise<void>(resolve=>{timer=window.setTimeout(resolve,ms);controller.signal.addEventListener("abort",()=>{clearTimeout(timer);resolve();},{once:true});});
    const maak=async():Promise<VoorbereideSamBoodschap|null>=>{
      // Bij een tijdelijke model-/spraakfout niet door een agenda of onvoorbereide terugval vervangen.
      for(let poging=0;poging<3&&!controller.signal.aborted;poging++) {
        if(poging)await wacht(15000);
        if(controller.signal.aborted)return null;
        let tekst=cache.current.get(schrijfSleutel);
        if(tekst===undefined){
          if(nieuwBriefje){
            const feiten=await leesActieBriefje(nieuwBriefje,controller.signal);
            const gebeurtenis={gebeurtenis:"nieuw actiebriefje",gevraagd:true,vorm:"spraakfeiten",feiten};
            const antwoord=hermes?await vraagHermes("reactie",gebeurtenis,controller.signal):await vraagLokaalMetStatus(engine,JSON.stringify({samReactie:gebeurtenis,karakter}),fetch,controller.signal);
            const uit=herstelSamBriefjeRol(hermes?leesHermesReactie(antwoord.waarde):leesSamReactie(antwoord.waarde),feiten);
            if(geldigeActieSpraak(uit,feiten))tekst=uit;
          }else{
            const antwoord=hermes?await vraagHermes("reactie",{gebeurtenis:"actueel dashboard",gevraagd:false,vorm:"spraakfeiten",feiten:{mededelingen:JSON.parse(invoer).spreekbriefing}},controller.signal):await vraagLokaalMetStatus(engine,invoer,fetch,controller.signal);
            const uit=hermes?leesHermesReactie(antwoord.waarde):leesSpreektekst(antwoord.waarde,invoer);
            if(uit!==null)tekst=uit;
          }
          if(controller.signal.aborted)return null;
          if(tekst!==undefined){if(cache.current.size>=16)cache.current.clear();cache.current.set(schrijfSleutel,tekst);}
        }
        if(tekst===undefined)continue;
        if(!tekst.trim())return null;
        // Hermes has decided what matters. No paid Phonic request until the
        // user clicks the line; Phonic improvises then using these facts.
        const boodschap={tekst};zetVoorbereid({sleutel:voorbereidingsSleutel,audio:boodschap});return boodschap;
      }
      return null;
    };
    const taak={sleutel:voorbereidingsSleutel,belofte:Promise.resolve(null) as Promise<VoorbereideSamBoodschap|null>,afgerond:false,opnieuw:()=>{
      taak.afgerond=false;
      taak.belofte=maak().catch(()=>null).then(audio=>{
        taak.afgerond=true;
        if(!controller.signal.aborted&&!audio&&!nieuwBriefje&&cache.current.get(schrijfSleutel)==="")zetStilVoorbereid(voorbereidingsSleutel);
        return audio;
      });
      return taak.belofte;
    }};
    voorbereiding.current=taak;void taak.opnieuw();
    return()=>{controller.abort();clearTimeout(timer);};
  },[desktop,settings.skin,bevestigd,voorbereidingsSleutel]);
  useEffect(() => {
    if (desktop || !invoer) return;
    const bekend = cache.current.get(schrijfSleutel);
    if (bekend !== undefined) {
      zetGeschreven({ sleutel: schrijfSleutel, tekst: bekend });
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const antwoord = hermes
        ? await vraagHermes("reactie", {gebeurtenis:"actueel dashboard", gevraagd:false, feiten:{mededelingen:JSON.parse(invoer).spreekbriefing}}, controller.signal)
        : await vraagLokaalMetStatus(engine, invoer, fetch, controller.signal);
      if (controller.signal.aborted) return;
      const tekst = hermes ? leesHermesReactie(antwoord.waarde) : leesSpreektekst(antwoord.waarde, invoer);
      if (tekst === null || (!tekst && !hermes)) { zetGeschreven({ sleutel: schrijfSleutel, tekst: terugval }); return; }
      if (cache.current.size >= 16) cache.current.clear();
      cache.current.set(schrijfSleutel, tekst);
      zetGeschreven({ sleutel: schrijfSleutel, tekst });
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [desktop, engine, hermes, invoer, schrijfSleutel]);
  useEffect(() => {
    if (settings.skin !== "gskin2") zetVoorleestekst(null);
  }, [settings.skin]);
  useLayoutEffect(() => {
    if (desktop) return;
    const ballon = ballonRef.current;
    const midden = ballon?.closest<HTMLElement>(".gskin2-midden");
    if (!ballon || !midden) return;
    const begrens = () => {
      ballon.style.removeProperty("--briefing-correctie");
      const zoom = ballon.currentCSSZoom || 1;
      const knip = parseFloat(getComputedStyle(midden).getPropertyValue("--gskin2-midden-knip-boven"));
      const boven = Math.max(0, midden.getBoundingClientRect().top - knip * zoom) + 8;
      const tekort = boven - ballon.getBoundingClientRect().top;
      if (tekort > 0) ballon.style.setProperty("--briefing-correctie", `${tekort / zoom}px`);
    };
    begrens();
    const kijker = new ResizeObserver(begrens);
    kijker.observe(ballon);
    kijker.observe(midden);
    window.addEventListener("resize", begrens);
    return () => { kijker.disconnect(); window.removeEventListener("resize", begrens); };
  }, [nieuw, desktop]);
  const stemming = getoond.some(m => m.stemming === "alertheid") ? "alertheid"
    : getoond.some(m => m.stemming === "aandacht") ? "aandacht" : "rust";
  return <>
    {settings.skin === "gskin2" && <GskinBriefingSpraak account={account} tekst={nieuw} stemming={stemming} desktop={desktop} replayScope={JSON.stringify([account,engine,hermes,afsprakenVersie,dagscope])}
      berichtSleutel={berichtSleutel ?? JSON.stringify([account, dashboard.dag, getoond.flatMap(m => m.sleutels)])}
      voorbereideAudio={klaarAudio} actieVoorrang={!!nieuwBriefje}
      wachtOpBoodschap={desktop&&bevestigd&&!!invoer&&!klaarAudio&&stilVoorbereid!==voorbereidingsSleutel?()=>{
        const taak=voorbereiding.current;
        return taak?.sleutel===voorbereidingsSleutel?(taak.afgerond?taak.opnieuw():taak.belofte):Promise.resolve(null);
      }:undefined}
      legeTekst={async signaal => {
        const context: SamContext = { gebeurtenis: "vraag naar actuele aandacht", gevraagd: true, feiten: bevestigd ? { briefjes: briefingActies.length, klaargelegd: briefingActies.slice(0, 3).map(actie => ({ afzender: actie.detail, actie: actie.titel })), ongelezen: samMailFeiten(ongelezen) } : { actueelOverzichtBeschikbaar: false } };
        const reactie = await formuleerSamReactie(context, signaal);
        const tekst = reactie ?? (hermes ? "Hermes reageert op dit moment niet. Probeer het zo nog eens." : ([openBriefjesTekst, bevestigd ? leesTekst(ongelezen) : ""].filter(Boolean).join(" ") || (bevestigd ? "Er staat nu niets voor je klaar." : "Ik heb de actuele berichten nog niet helemaal kunnen ophalen.")));
        return { tekst, context, herhaalbaar: !hermes || reactie !== null };
      }}
      onLezen={tekst => zetVoorleestekst(tekst ? { sleutel: inhoudSleutel, tekst } : null)}
      onGehoord={()=>{
        // De Mac heeft geen wegklikbare ballon meer. Markeer pas bij volledig
        // beluisteren de daadwerkelijk uitgesproken mededelingen als gezien.
        const bewaard=leesBriefingGeheugen(sleutel);
        const gezien=[...new Set([...bewaard.gezien,...geheugen.gezien,...getoond.flatMap(m=>m.sleutels)])].slice(-250);
        const volgend={...bewaard,gezien};
        zetGeheugen(volgend);
        try{localStorage.setItem(sleutel,JSON.stringify(volgend));}catch{}
      }} />}
    {!desktop && nieuw && <div ref={ballonRef} className="gskin2-briefing">
    <button type="button" className="gskin2-briefing-weg focus-ring"
      onClick={() => {
        const bewaard = leesBriefingGeheugen(sleutel);
        const gezien = [...new Set([...bewaard.gezien, ...geheugen.gezien, ...getoond.flatMap(m => m.sleutels)])].slice(-250);
        // De rest blijft op het dashboard. Het wegklikken hoort geen tweede
        // reeks meldingen te starten. Een nieuwe wijziging krijgt een eigen sleutel.
        const eerderOvergeslagen = bewaard.dag === dashboard.dag ? bewaard.overgeslagen : [];
        const overgeslagen = [...new Set([...eerderOvergeslagen, ...bekendeSleutels, ...aanbod.flatMap(m => m.sleutels)])]
          .filter(id => !gezien.includes(id));
        const volgend = { dag: dashboard.dag, gezien, overgeslagen };
        zetGeheugen(volgend);
        try { localStorage.setItem(sleutel, JSON.stringify(volgend)); } catch {}
      }}>
      {nieuw}<span className="sr-only"> Samenvatting sluiten</span><span className="gskin2-briefing-kruis" aria-hidden="true">×</span>
    </button>
  </div>}
  </>;
}

function voegDagenToe(dag: string, aantal: number): string {
  const d = new Date(dag + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + aantal);
  return d.toISOString().slice(0, 10);
}

export function GskinVooruitzicht({ punten, plan, dashboard, profiel, loading, error, verouderd, items, klok, onHeeftActies, onKaartOpen, mailOpen = false }: {
  punten: Aandachtspunt[];
  plan: ReturnType<typeof dagBriefing>;
  dashboard: ReturnType<typeof dagContext>;
  profiel: Voorkeurenprofiel | null;
  loading: boolean;
  error?: string | null;
  verouderd: boolean;
  items: MailAssessment[];
  klok: number;
  onHeeftActies?: (heeft: boolean) => void;
  onKaartOpen?: () => void;
  mailOpen?: boolean;
}) {
  const { account, settings, desktop } = useApp();
  const { ongelezenIds } = useInbox();
  const notitieAccount=desktop?account?.email:undefined;
  const notities=useFocusNotities(notitieAccount);
  const documentvel = useGskinDocumentvel();
  const [kaartBreed,zetKaartBreed]=useState(false);
  useEffect(()=>{const media=window.matchMedia("(min-width:1024px)");const meet=()=>{const allowed=desktop?media.matches:webKaartToegestaan();zetKaartBreed(allowed);if(!allowed){zetKaartGereed(false);kaartActiefRef.current=false;zetRustKaartVrij(true);zetKaartActief(false);}};meet();media.addEventListener("change",meet);return()=>media.removeEventListener("change",meet);},[desktop]);
  const [kaartActief, zetKaartActief] = useState(false);
  const kaartActiefRef=useRef(false),[rustKaartVrij,zetRustKaartVrij]=useState(true);
  const kaartActiefGecommit=useRef(false);
  useLayoutEffect(()=>{kaartActiefGecommit.current=kaartActief;},[kaartActief]);
  const wijzigKaartActief = useCallback((actief: boolean) => {
    if (actief) onKaartOpen?.();
    if(kaartActiefRef.current!==actief)zetRustKaartVrij(!actief&&!kaartActiefGecommit.current);
    kaartActiefRef.current=actief;zetKaartActief(actief);
  }, [onKaartOpen]);
  const rustKaartGereed=useCallback(()=>{if(!kaartActiefRef.current)zetRustKaartVrij(true);},[]);
  const [kaartGereed, zetKaartGereed] = useState(false);
  const wijzigKaartGereed=useCallback((gereed:boolean)=>{zetKaartGereed(gereed);if(!gereed&&!kaartActiefRef.current)zetRustKaartVrij(true);},[]);
  const kaartFocus=kaartBreed && kaartGereed && kaartActief && !mailOpen;
  const wachtRust=kaartBreed&&kaartGereed&&!rustKaartVrij;
  const bordDiep=kaartFocus||wachtRust;
  // One reversible depth progress drives the retained paper wall. First the
  // paper visibly sinks in perspective, then it dissolves. No CSS visibility
  // timer or layout pruning can end the animation before Motion completes.
  const bordDiepte=useMotionValue(0);
  const bordDekking=useTransform(bordDiepte,[0,.2,1],[1,.98,0]);
  const bordSchaal=useTransform(bordDiepte,[0,.2,1],[1,.92,.9]);
  const bordVervaging=useTransform(bordDiepte,[0,.25,1],["0px","0px","1.8px"]);
  const [bordHerstelt,zetBordHerstelt]=useState(false),[bordUit,zetBordUit]=useState(false);
  useLayoutEffect(()=>{
    let geannuleerd=false;const doel=bordDiep?1:0;const afstand=Math.abs(doel-bordDiepte.get());
    const gereed=()=>{if(geannuleerd)return;zetBordUit(doel===1);zetBordHerstelt(doel===1);};
    if(!bordDiep)zetBordUit(false);
    if(!kaartGereed||afstand<.001||window.matchMedia("(prefers-reduced-motion: reduce)").matches){bordDiepte.set(doel);gereed();return;}
    zetBordHerstelt(true);
    const beweging=animate(bordDiepte,doel,{duration:Math.max(.15,1.3*afstand),ease:[.42,0,.58,1],onComplete:gereed});
    return()=>{geannuleerd=true;beweging.stop();};
  },[bordDiep,kaartGereed,bordDiepte]);
  const bordGeblokkeerd=bordDiep||bordHerstelt;
  const bordStijl={opacity:bordDekking,"--postit-diepte-schaal":bordSchaal,"--postit-diepte-blur":bordVervaging} as MotionStyle;
  const acties = useMemo(() => {
    const maakStap = (punt: Aandachtspunt, fase: "moet" | "mag"): FocusActie => {
      const item = punt.item;
      const factuur = item.invoice;
      const termijn = punt.termijn ?? factuur?.dueDate ?? item.deadline ?? "";
      const valuta = /^[A-Z]{3}$/.test(factuur?.currency ?? "") ? factuur!.currency! : "EUR";
      const bedrag = factuur?.amount != null && Number.isFinite(factuur.amount)
        ? factuur.amount.toLocaleString("nl-NL", { style: "currency", currency: valuta })
        : "";
      const soort = factuur ? "Factuur" : punt.soort === "beantwoorden" ? "E-mail" : punt.soort === "betalen" ? "Betaling" : "Actie";
      const ruweAfzender = factuur ? (factuur.supplier || item.from) : item.from;
      const korteAfzender = zonderBedrijfsvorm(ruweAfzender);
      const detail = factuur && factuur.supplier && factuur.supplier !== item.from
        ? korteAfzender
        : postitAfzenderNaam(korteAfzender, item.fromEmail);
      return {
        sleutel: `mail:${item.conversationId}`,
        fase,
        soort,
        icoon: factuur ? "factuur" : punt.soort === "beantwoorden" ? "mail" : "taak",
        titel: atelierActietitel(item),
        detail,
        bedrag,
        termijn: termijn ? deadlineLabel(termijn) : fase === "moet" ? "Nu" : "Deze week",
        dringend: fase === "moet",
        test: false,
      };
    };
    const eindDag = voegDagenToe(dashboard.dag, 6);
    const dagEnTijd = (ruw?: string, standaardTijd = "23:59") => {
      if (!ruw) return { dag: "", tijd: standaardTijd };
      const iso = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(ruw);
      if (iso) return { dag: iso[1], tijd: iso[2] ?? standaardTijd };
      const tijd = Date.parse(ruw);
      if (!Number.isFinite(tijd)) return { dag: "", tijd: standaardTijd };
      const datum = new Date(tijd);
      return {
        dag: datum.toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }),
        tijd: datum.toLocaleTimeString("nl-NL", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit", hour12: false }),
      };
    };
    const momentVoor = (dag: string, tijd: string) => {
      if (!dag) return Number.MAX_SAFE_INTEGER;
      const moment = Date.parse(`${dag}T${tijd}:00`);
      return Number.isFinite(moment) ? moment : Number.MAX_SAFE_INTEGER;
    };
    const datumVanPunt = (punt: Aandachtspunt) => punt.termijn ?? punt.item.invoice?.dueDate ?? punt.item.deadline ?? "";
    const soortOrde = (item: MailAssessment, soort: string) =>
      item.invoice || soort === "Betaling" ? 0 : soort === "E-mail" ? 1 : 2;
    const alle: { sort: number; tie: number; item: FocusActie }[] = [];
    const voegPuntToe = (punt: Aandachtspunt, fase: "moet" | "mag") => {
      const { dag: ruweDag, tijd } = dagEnTijd(datumVanPunt(punt));
      const dag = ruweDag || dashboard.dag;
      const stap = maakStap(punt, fase);
      alle.push({
        sort: momentVoor(dag, tijd),
        tie: (fase === "moet" ? 0 : 10) + soortOrde(punt.item, stap.soort),
        item: stap,
      });
    };

    for (const punt of punten) {
      const dag = dagEnTijd(datumVanPunt(punt)).dag;
      if (!dag || dag <= eindDag) voegPuntToe(punt, "moet");
    }
    alle.sort((a, b) => a.sort - b.sort || a.tie - b.tie);
    return alle.map(entry => entry.item);
  }, [punten, profiel, klok, dashboard.dag]);

  function openWeekstroom(sleutel: string, event: React.MouseEvent<HTMLElement> | null) {
    if (!documentvel) return;
    if (notitieAccount&&sleutel.startsWith("note:")) {
      const note=notities.find(n=>n.id===sleutel.slice(5));
      if(note&&event)documentvel.open(event,{sleutel,titel:note.title,inhoud:<FocusNotitieDocument account={notitieAccount} note={note}/>});
      return;
    }
    if (sleutel.startsWith("mail:")) {
      const id = sleutel.slice(5);
      const item = items.find(mail => mail.conversationId === id);
      if (!item || !event) return;
      documentvel.open(event, {
        sleutel: `klaargezet:${id}`,
        titel: atelierActietitel(item),
        inhoud: <GskinMailDocument item={item} />,
      });
    }
  }

  const heeftActies = acties.length > 0;
  const mailBordBeschikbaar=!(loading&&!plan)&&!error;
  const bordActies=useMemo(()=>[...(mailBordBeschikbaar?acties:[]),...notities.map(noteActie)],[mailBordBeschikbaar,acties,notities]);
  const heeftBordActies=heeftActies||notities.length>0;
  useEffect(() => {
    onHeeftActies?.(heeftBordActies);
  }, [heeftBordActies, onHeeftActies]);
  const reduced = useReducedMotion();
  const bevestigdLeeg = !heeftActies && !loading && !error && !verouderd;
  const [leegBekend, zetLeegBekend] = useState(false);
  useEffect(() => {
    if (heeftActies || error) zetLeegBekend(false);
    else if (bevestigdLeeg) zetLeegBekend(true);
  }, [heeftActies, bevestigdLeeg, error]);
  const hadActies = useRef(false);
  useEffect(() => {
    if (heeftActies) {
      annuleerAllesAfgehandeldMelding();
      hadActies.current = true;
      return;
    }
    if (bevestigdLeeg && hadActies.current) {
      hadActies.current = false;
      speelAllesAfgehandeldMelding(items.filter(item => !item.archivedAt && !item.savedAt && !item.handledAt && !item.handledByUser && ongelezenIds.includes(item.conversationId)));
    }
  }, [heeftActies, bevestigdLeeg, items, ongelezenIds]);
  const inboxStatus=kaartBreed && (desktop||kaartGereed) && error && !mailOpen ? <div className={`focus-kaart-inboxstatus ${kaartGereed?"focus-kaart-inboxstatus-inline":"focus-kaart-bediening"}`} role="status" aria-label="Inbox niet beschikbaar" title="Inbox niet beschikbaar. Focus kan Gmail momenteel niet synchroniseren.">
      <span className="glass-float focus-kaart-knop" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M13 18H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v3M3 6l9 6 9-6"/><path d="m18 10-5 7h4l-1 5 6-8h-4z" fill="var(--dot-red)" stroke="var(--dot-red)" strokeWidth=".8"/></svg></span>
    </div> : null;
  return <>
    {/* The desktop header animation must remain mounted even if Supabase or
        inbox data is unavailable. The briefing still rejects unconfirmed data. */}
    {account?.email && (desktop || !(loading && !plan && !leegBekend) && !error) && <BriefBubble key={account.email} account={account.email} dashboard={dashboard} punten={punten} klok={klok} acties={acties} bevestigd={!loading && !error && !verouderd} />}
    {kaartBreed && account?.email && <FocusKaart account={account.email} verborgen={false} privacyOccluded={mailOpen} actief={kaartActief} onActief={wijzigKaartActief} onGereed={wijzigKaartGereed} onRustGereed={rustKaartGereed} inboxStatus={kaartGereed?inboxStatus:undefined} />}
    {!kaartGereed && inboxStatus}
    <motion.div className="focus-kaart-bordlaag" data-kaart-gereed={kaartGereed} data-kaart-focus={kaartFocus} data-kaart-afgedekt={bordDiep&&bordUit} data-bord-diepte={bordGeblokkeerd} style={bordStijl} inert={bordGeblokkeerd} aria-hidden={kaartFocus || undefined}>
    {notities.length===0&&loading && !plan && !leegBekend ? <p role="status">Vooruitblik laden…</p> : notities.length===0&&error ? (
      kaartBreed && (desktop||kaartGereed) ? null : <p role="status">De inbox is niet beschikbaar. Daardoor kan Gskin geen actuele vooruitblik tonen.</p>
    ) : <>
      {verouderd && <p role="status" className="gskin2-melding">De laatste mailgegevens zijn mogelijk verouderd.</p>}
      <AnimatePresence mode="wait">
        {bordActies.length ? <motion.div key="postits" initial={false} animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: reduced ? 0 : .18 } }}>
          <GskinFocusdashboard items={bordActies} onOpen={openWeekstroom} geblokkeerd={bordGeblokkeerd} portalStijl={bordStijl} afgedekt={bordDiep&&bordUit} privacyVerborgen={mailOpen}
            notitieFont={settings.notitieFont}
            notitieTekstgrootte={settings.notitieTekstgrootte}
            opslagSleutel={account?.email ? `gskin2-postit-plak:${account.email}` : "gskin2-postit-plak"} />
        </motion.div> : (bevestigdLeeg || leegBekend) && !kaartGereed ? <GskinEmptyCanvas key="helemaal-bij" /> : null}
      </AnimatePresence>
    </>}
    </motion.div>
  </>;
}

const contextTabs = ["Thuis", "Backlog", "Media", "Nieuws", "Notities"] as const;

type BewaardMedia = { id: string; artikel: Artikel; savedAt: string };

/** Centrale opslag: bewaarde e-mails, video's, nieuwsartikelen en X-bookmarks per maand. */
function datumVan(d?:string) {
  return d ? Date.parse(d.length===10 ? d+"T12:00:00":d) : NaN;
}

type Post = {tijd:number; id:string; inhoud:React.ReactNode; zoek?:string};
function groepeer(posts:Post[],per:"jaar"|"dag"|"maand",timeZone?:string) {
  const groepen = new Map<string,Post[]>();
  for (const p of [...posts].sort((a,b)=>(b.tijd||0)-(a.tijd||0))) {
    const d = new Date(p.tijd);
    const label = !Number.isFinite(p.tijd)?"Onbekend":d.toLocaleDateString("nl-NL",{
      year:"numeric",month:per==="jaar"?undefined:"short",day:per==="dag"?"numeric":undefined,timeZone});
    if (!groepen.has(label)) groepen.set(label,[]);
    groepen.get(label)!.push(p);
  }
  return [...groepen];
}

function PostGroepen({posts,dag=false,timeZone}:{posts:Post[];dag?:boolean;timeZone?:string}) {
  return groepeer(posts,dag?"dag":"maand",timeZone).map(([label,groep])=>{
    const d = new Date(groep[0].tijd);
    return <section className="post-groep" key={label} aria-label={label}>
      <h3 aria-label={label} className="post-marge">{label==="Onbekend"?"—":<>
        {dag && <b>{d.getDate()}</b>}{d.toLocaleDateString("nl-NL",{month:"short",timeZone})}
      </>}</h3>
      <div>{dag && d.toDateString()===new Date().toDateString() && <h3>Vandaag</h3>}
        {groep.map(p=><div key={p.id}>{p.inhoud}</div>)}
      </div>
    </section>;
  });
}

function Bewaard({items}:{items:MailAssessment[]}) {
  const [media,zetMedia] = useState<BewaardMedia[]>([]);
  const [zoek,zetZoek] = useState("");
  const [stand,zetStand] = useState<Record<string,boolean>>({});
  const {bookmarks} = useXBookmarks();
  const vel = useGskinDocumentvel();
  useEffect(()=>{
    const c = new AbortController();
    fetch("/api/media/bewaard",{cache:"no-store",signal:c.signal})
      .then(r=>r.ok?r.json():null).then(d=>{if(!c.signal.aborted && Array.isArray(d?.items)) zetMedia(d.items);})
      .catch(()=>undefined);
    return ()=>c.abort();
  },[]);
  async function verwijderMedia(id:string) {
    const r = await fetch("/api/media/bewaard",{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({id})}).catch(()=>null);
    if (!r?.ok) return false;
    zetMedia(lijst=>lijst.filter(m=>m.id!==id));
    vel?.sluit();
    return true;
  }
  const term = zoek.trim().toLowerCase();
  const posts:Post[] = items.filter(i=>i.savedAt && !i.archivedAt).map(i=>({
    id:i.conversationId,tijd:datumVan(i.receivedAt),zoek:[i.subject,i.from,i.fromEmail,i.shortSubject].join(" "),
    inhoud:<Uitklapper item={i} gebruikOnderwerp lijnIcoon/>}));
  function voeg(id:string,tijd:number,titel:string,bron:string,inhoud:React.ReactNode,foto?:string) {
    posts.push({id,tijd,zoek:bron+" "+titel,inhoud:<button type="button" className="post-rij" aria-haspopup="dialog"
      aria-expanded={vel?.sleutel===id} data-gskin-document-bron="" onClick={e=>vel?.open(e,{sleutel:id,titel,inhoud})}>
      <span className="post-tekst"><small>{bron}</small>{titel}</span>
      {foto && <img src={foto} alt="" loading="lazy" referrerPolicy="no-referrer"/>}
    </button>});
  }
  for(const {id,artikel} of media) voeg("media:"+id,artikel.datum||NaN,artikel.titel,artikel.bron,
    <FeedKaart artikel={artikel} open wissel={()=>vel?.sluit()} bewaard opBewaren={()=>verwijderMedia(id)}/>,artikel.foto);
  for(const {tweet,savedAt} of bookmarks) voeg("x:"+tweet.id,datumVan(tweet.createdAt)||datumVan(savedAt),
    tweet.text||"Bericht op X",tweet.author.name+" · @"+tweet.author.username,<XTweetPreview tweet={tweet}/>);
  const jaren = groepeer(posts.filter(p=>p.zoek?.toLowerCase().includes(term)),"jaar");
  return <div className="postvak">
    <input type="search" className="post-zoek" aria-label="Zoeken in Bewaard" placeholder="Zoeken" value={zoek} onChange={e=>zetZoek(e.target.value)}/>
    {!jaren.length && <p>{term?"Geen zoekresultaten.":"Nog niets bewaard."}</p>}
    {jaren.map(([jaar,groep],index)=>{
      const open = !!term || (stand[jaar] ?? index===0);
      return <section className="post-jaar" key={jaar} aria-label={jaar}>
        <h2><button type="button" aria-expanded={open} disabled={!!term} onClick={()=>zetStand({...stand,[jaar]:!open})}>
          {jaar}<small>{groep.length} {groep.length===1?"bericht":"berichten"}</small>
          {!term && <span aria-hidden>{open?"−":"+"}</span>}
        </button></h2>
        {open && <PostGroepen posts={groep}/>}
      </section>;
    })}
  </div>;
}

function NotitiesArchief({account,zichtbaar,native}:{account:string;zichtbaar:boolean;native:boolean}){
  const [zoek,zetZoek]=useState("");const [stand,zetStand]=useState<Record<string,boolean>>({});
  const vel=useGskinDocumentvel();const {pagina,bezig,fout,vernieuw,meer}=useFocusNotitieArchief(account,zichtbaar,native);
  const term=zoek.trim().toLowerCase(),timeZone="Europe/Amsterdam";
  const dagOpmaak=new Intl.DateTimeFormat("nl-NL",{day:"numeric",timeZone});
  const maandOpmaak=new Intl.DateTimeFormat("nl-NL",{month:"long",timeZone});
  const posts:Post[]=pagina.notes.map(note=>({id:note.id,tijd:datumVan(note.createdAt),zoek:note.title,
    inhoud:<button type="button" className="post-rij" aria-haspopup="dialog" aria-expanded={vel?.sleutel===`note:${note.id}`} data-gskin-document-bron="" onClick={e=>vel?.open(e,{sleutel:`note:${note.id}`,titel:note.title,inhoud:<FocusNotitieDocument account={account} note={note} native={native}/>})}><span className="post-tekst focus-memo-rij"><small><time dateTime={note.createdAt} aria-label={`${dagOpmaak.format(new Date(note.createdAt))} ${maandOpmaak.format(new Date(note.createdAt))}`}><b>{dagOpmaak.format(new Date(note.createdAt))}</b><span>{maandOpmaak.format(new Date(note.createdAt))}</span></time></small><span>{note.title}</span></span></button>}));
  const jaren=groepeer(posts.filter(p=>p.zoek?.toLowerCase().includes(term)),"jaar",timeZone);
  return <div className="postvak"><div className="flex items-center gap-2"><input type="search" className="post-zoek" aria-label="Zoeken in Memo’s" placeholder="Zoeken" value={zoek} onChange={e=>zetZoek(e.target.value)}/><button type="button" className="glass-chip focus-ring rounded-full px-3 py-2 text-[12px]" disabled={bezig} onClick={vernieuw}>Vernieuwen</button></div>
    {fout&&<p role="alert" className="mt-3 text-[13px]">{fout}</p>}
    {bezig&&!pagina.notes.length&&<p role="status" className="mt-3">Memo’s ophalen…</p>}
    {!jaren.length&&!bezig&&!fout&&<p className="mt-3">{term?pagina.nextPageToken?"Geen zoekresultaten in geladen memo’s. Laad meer om verder te zoeken.":"Geen zoekresultaten.":"Nog geen memo’s in de gekozen Google Drive-map."}</p>}
    {jaren.map(([jaar,groep],index)=>{const open=!!term||(stand[jaar]??index===0);return <section className="post-jaar" key={jaar} aria-label={jaar}><h2><button type="button" aria-expanded={open} disabled={!!term} onClick={()=>zetStand({...stand,[jaar]:!open})}>{jaar}<small>{groep.length} {groep.length===1?"memo":"memo’s"}</small>{!term&&<span aria-hidden>{open?"−":"+"}</span>}</button></h2>{open&&<PostGroepen posts={groep} timeZone={timeZone}/>}</section>;})}
    {pagina.nextPageToken&&<button type="button" className="glass-chip focus-ring rounded-full px-4 py-2 text-[13px] mt-3" disabled={bezig} onClick={meer}>{bezig?"Ophalen…":"Meer memo’s"}</button>}
  </div>;
}

function geld(cent:number,valuta:string) {
  return (cent/100).toLocaleString("nl-NL",{style:"currency",currency:valuta});
}

function openDeclaratieTotaal(items: MailAssessment[]) {
  const som = new Map<string, number>();
  for (const mail of items) {
    const code = (mail.bonnetje?.valuta || mail.invoice?.currency || "EUR").trim().toUpperCase();
    const valuta = /^[A-Z]{3}$/.test(code) ? code : "EUR";
    const waarde = mail.bonnetje ? mail.bonnetje.totaal : mail.invoice?.amount;
    if (waarde == null || !Number.isFinite(waarde)) continue;
    som.set(valuta, (som.get(valuta) ?? 0) + Math.round(waarde * 100));
  }
  if (!som.size) return "";
  return [...som].map(([code, cent]) => code === "EUR"
    ? (cent / 100).toLocaleString("nl-NL", { maximumFractionDigits: 0 })
    : (cent / 100).toLocaleString("nl-NL", { style: "currency", currency: code, minimumFractionDigits: 0, maximumFractionDigits: 0 })).join(" + ");
}

function Declareren({items,modus}:{items:MailAssessment[];modus:DeclarerenModus}) {
  const {loading,error} = useInbox();
  const lijst:Post[] = [];
  const som = new Map<string,number>();
  let onbekend = false;
  for (const mail of items) {
    const b = mail.bonnetje, f = mail.invoice;
    if (Boolean(b) !== (modus === "declaraties")) continue;
    const code = (b?.valuta||f?.currency||"EUR").trim().toUpperCase();
    const valuta = /^[A-Z]{3}$/.test(code)?code:"EUR";
    const waarde = b?b.totaal:f?.amount;
    const cent = waarde!=null && Number.isFinite(waarde)?Math.round(waarde*100):null;
    if (cent!=null) som.set(valuta,(som.get(valuta)??0)+cent);
    else onbekend = true;
    lijst.push({id:mail.conversationId,tijd:datumVan(mail.handledAt || mail.payment?.paidAt || mail.paidAt || b?.datum),
      inhoud:<Uitklapper item={mail} overzicht={cent==null?"—":geld(cent,valuta)}/>});
  }
  const aantal = lijst.length;
  const soortnaam = modus === "zorg"
    ? (aantal === 1 ? "factuur" : "facturen")
    : (aantal === 1 ? "uitgave" : "uitgaven");
  return <div className="postvak">
    {!loading && !error && <small className="post-aantal">{aantal} te declareren {soortnaam}</small>}
    <div className="post-sommen" aria-live="polite">
      <span className="post-totaal">Totaal</span>
      <div>
      {error?<span>Niet beschikbaar</span>:loading?<span>Laden…</span>:!lijst.length?<strong>{geld(0,"EUR")}</strong>:<>
        {[...som].map(([code,cent])=><strong key={code}>{geld(cent,code)}</strong>)}
        {onbekend && <span>Bedrag onbekend</span>}
      </>}
      </div>
    </div>
    {!loading && !error && !lijst.length && <p>Niets te declareren.</p>}
    <PostGroepen posts={lijst}/>
  </div>;
}

function Overig({ items, elders, klok }: {items:MailAssessment[]; elders:MailAssessment[]; klok:number}) {
  const [open, zetOpen] = useState<string | null>(null);
  const groepen = overigeMailgroepen(items, elders, klok);
  if (!groepen.length) return <p>Geen overige berichten.</p>;
  return <div className="postvak">
    {groepen.map(groep => <section className="post-groep" key={groep.titel} aria-label={groep.titel}>
      <div className="post-marge" aria-hidden>{groep.titel==="Mijn actie nodig"?<CircleAlert size={20}/>:<Info size={20}/>}</div>
      <div><h3>{groep.titel}</h3>
      {groep.items.map(item => <Uitklapper key={item.conversationId} item={item} lijnIcoon
        gebruikOnderwerp={groep.titel !== "Mijn actie nodig"}
        inline={{open:open === item.conversationId, wissel:() => zetOpen(vorige => vorige === item.conversationId ? null : item.conversationId)}} />)}
    </div></section>)}
  </div>;
}

type GskinContextProps = {
  gedimd: boolean; zichtbaar?:boolean; memosBeschikbaar?:boolean; items: MailAssessment[]; elders: MailAssessment[]; declareItems: MailAssessment[]; klok: number;
};

export function GskinContext(props: GskinContextProps) {
  return <XDMProvider><GskinContextInhoud {...props} /></XDMProvider>;
}

let onthoudenContextTab = "Backlog";

function GskinContextInhoud({ gedimd, zichtbaar=true, memosBeschikbaar=false, items, elders, declareItems, klok }: GskinContextProps) {
  const { gesprekken: dmGesprekken, fetchedAt: dmFetchedAt, laad: laadDm } = useXDM();
  const { account, settings, desktop, settingsReady } = useApp();
  const [xGekoppeld, zetXGekoppeld] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    fetch("/api/x/accounts", { cache: "no-store", signal: c.signal })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (c.signal.aborted) return;
        const accounts = Array.isArray(data?.accounts) ? data.accounts : [];
        zetXGekoppeld(accounts.length > 0);
      })
      .catch(() => undefined);
    return () => c.abort();
  }, []);
  // Onthoud de gekozen kolom over paginawissels heen (bijv. terug van een
  // andere pagina), zodat een lopende video in Media blijft staan.
  const [tab, zetTab] = useState<string>(() => !memosBeschikbaar&&onthoudenContextTab==="Notities"?"Backlog":onthoudenContextTab);
  useEffect(()=>{if(!memosBeschikbaar&&tab==="Notities"){onthoudenContextTab="Backlog";zetTab("Backlog");}},[memosBeschikbaar,tab]);
  const thuis = useThuisVerbinding(desktop,settingsReady && !!account,settings.hueBrug,settings.hueSleutel,settings.hueLampIds, tab === "Thuis", account?.email ?? "");
  const hueDebug = useHueDebugAan();
  const thuisBeschikbaar = !!(thuis?.hue || thuis?.sonos) || hueDebug;
  useEffect(() => {
    if (thuis && !thuisBeschikbaar && tab === "Thuis") {
      onthoudenContextTab = "Backlog";
      zetTab("Backlog");
    }
  },[thuis,thuisBeschikbaar,tab]);
  const videoStatus = gebruikVideoStatus();
  const xVideoStatus = gebruikXVideoStatus();
  const macApp = typeof document !== "undefined" && document.documentElement.hasAttribute("data-gskin-desktop");
  const youtubeEindeGemeld = useRef<Set<string>>(new Set());
  const wisYoutubeVoortgang = (id: string) => {
    try {
      const opgeslagen = JSON.parse(localStorage.getItem("gskin2-yt-voortgang") || "{}");
      if (opgeslagen && id in opgeslagen) {
        delete opgeslagen[id];
        localStorage.setItem("gskin2-yt-voortgang", JSON.stringify(opgeslagen));
      }
    } catch {}
  };
  const markeerYoutubeVolledig = (id: string, extra?: { titel?: string; kanaal?: string; duur?: number; seconden?: number }) => {
    wisYoutubeVoortgang(id);
    if (!account?.email) return;
    const live = leesYoutubeLive();
    const vanLive = live?.id === id ? live : null;
    const duur = extra?.duur && extra.duur > 0 ? Math.round(extra.duur) : vanLive?.duur ? Math.round(vanLive.duur) : undefined;
    const seconden = extra?.seconden ?? vanLive?.positie ?? duur ?? 0;
    meldLokaalKijkmoment(account.email, {
      videoId: id,
      titel: (extra?.titel || vanLive?.titel || "YouTube-video").slice(0, 200),
      kanaal: (extra?.kanaal || vanLive?.kanaal || "").slice(0, 100),
      volledig: true,
      gespeeld: Math.max(0, Math.round(seconden || duur || 0)),
      duur,
      percentage: 1,
    });
  };
  const meldYoutubeEinde = (id: string, extra?: { titel?: string; kanaal?: string; duur?: number; seconden?: number }) => {
    if (youtubeEindeGemeld.current.has(id)) return;
    youtubeEindeGemeld.current.add(id);
    markeerYoutubeVolledig(id, extra);
    wisAfspelendeVideo(id);
    window.dispatchEvent(new CustomEvent("gskin2:video-einde", { detail: { id } }));
  };
  useEffect(() => {
    document.documentElement.toggleAttribute("data-gskin-gedimd", gedimd);
    if (!macApp) return;
    void fetch("/native/youtube-speler/dim", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gedimd }),
    }).catch(() => undefined);
  }, [gedimd, macApp]);
  const wisselXVideoKnop = () => {
    const { id, speelt, popout } = xVideoStatus;
    if (!id) return;
    if (popout) {
      if (!macApp) return;
      void fetch("/native/x-video-bediening", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ opdracht: speelt ? "pause" : "play" }),
      }).catch(() => undefined);
      return;
    }
    wisselXVideo(id);
  };
  const wisselVideo = () => {
    const { id, speelt } = videoStatus;
    if (!id) return;
    if (schakelLosVenster(id)) return;
    const opdracht = speelt ? "pauseVideo" : "playVideo";
    if (macApp) {
      // De Mac-popout is een apart Tauri-venster; stuur de opdracht daarheen.
      // Bestaat er geen popout, dan valt de knop terug op de speler in de kaart.
      const naarKaart = () => window.dispatchEvent(new CustomEvent("gskin2:video-toggle", { detail: { id, opdracht } }));
      void fetch("/native/youtube-popout/bediening", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ opdracht }),
      }).then(antwoord => { if (!antwoord.ok) naarKaart(); }).catch(naarKaart);
      return;
    }
    window.dispatchEvent(new CustomEvent("gskin2:video-toggle", { detail: { id, opdracht } }));
  };
  const [mediaBezocht, zetMediaBezocht] = useState(false);
  const [bewaardBezocht, zetBewaardBezocht] = useState(false);
  // De native pop-out meldt zijn positie via de lokale Mac-server; daarmee
  // loopt de Sonos-tijdlijn gelijk met de YouTube-popout, ook na hervatten.
  useEffect(() => {
    const voortgang = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; seconden?: number; titel?: string; kanaal?: string; duur?: number }>).detail;
      const seconden = detail?.seconden;
      if (!detail?.id || typeof seconden !== "number" || !Number.isFinite(seconden)) return;
      const duur = detail.duur && detail.duur > 0 ? detail.duur : undefined;
      if (duur && seconden >= duur) {
        meldYoutubeEinde(detail.id, { titel: detail.titel, kanaal: detail.kanaal, duur, seconden });
      } else {
        youtubeEindeGemeld.current.delete(detail.id);
        try {
          const opgeslagen = JSON.parse(localStorage.getItem("gskin2-yt-voortgang") || "{}");
          if (seconden >= 1) {
            opgeslagen[detail.id] = Math.floor(seconden);
            localStorage.setItem("gskin2-yt-voortgang", JSON.stringify(opgeslagen));
          }
        } catch {}
      }
      zetYoutubeLive({
        id: detail.id,
        positie: seconden,
        titel: detail.titel || undefined,
        kanaal: detail.kanaal || undefined,
        duur,
      });
    };
    window.addEventListener("gskin2:youtube-voortgang", voortgang);
    return () => window.removeEventListener("gskin2:youtube-voortgang", voortgang);
  }, [account?.email]);
  useEffect(() => {
    if (!macApp) return;
    const status = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; speelt?: boolean; eind?: boolean }>).detail;
      if (!detail?.id) return;
      if (detail.eind) wisXVideo(detail.id);
      else meldXPopoutStatus(detail.id, !!detail.speelt);
    };
    const terug = () => wisXPopout();
    window.addEventListener("gskin2:x-video-popout-status", status);
    window.addEventListener("gskin2:x-video-popout-terug", terug);
    return () => {
      window.removeEventListener("gskin2:x-video-popout-status", status);
      window.removeEventListener("gskin2:x-video-popout-terug", terug);
    };
  }, [macApp]);
  // De YouTube-popout meldt zijn echte speelstatus (spelen, pauzeren, einde);
  // daarmee wisselt de play/pauze-knop op de Media-tab mee.
  useEffect(() => {
    if (!macApp) return;
    const status = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; staat?: number }>).detail;
      if (!detail?.id || typeof detail.staat !== "number") return;
      if (detail.staat === 1) {
        youtubeEindeGemeld.current.delete(detail.id);
        meldVideoStatus(detail.id, true);
      } else if (detail.staat === 2) meldVideoStatus(detail.id, false);
      else if (detail.staat === 0) meldYoutubeEinde(detail.id);
    };
    window.addEventListener("gskin2:video-popout-status", status);
    return () => window.removeEventListener("gskin2:video-popout-status", status);
  }, [macApp, account?.email]);
  const [declarerenModus, zetDeclarerenModus] = useState<DeclarerenModus>("declaraties");
  const [nieuwsBezocht, zetNieuwsBezocht] = useState(false);
  const [verzonden,zetVerzonden] = useState<Record<string,number>>({});
  const opDatum = useCallback((id:string,tijd:number)=>{
    zetVerzonden(oud=>oud[id]===tijd ? oud : {...oud,[id]:tijd});
  },[]);
  const [nieuwsOpen, zetNieuwsOpen] = useState<string | null>(null);
  const [nieuwsModus, zetNieuwsModus] = useState<NieuwsModus>(() => {
    try {
      const opgeslagen = localStorage.getItem("gskin2-nieuws-modus");
      return opgeslagen === "x" || opgeslagen === "replies" || opgeslagen === "dm" ? opgeslagen : "persoonlijk";
    } catch { return "persoonlijk"; }
  });
  const [bezochtNieuws, zetBezochtNieuws] = useState<Set<NieuwsModus>>(() => new Set([nieuwsModus]));
  const actieveNieuwsModus: NieuwsModus = xGekoppeld ? nieuwsModus : "persoonlijk";
  const nieuwsTabs: NieuwsModus[] = xGekoppeld ? ["persoonlijk", "x", "replies", "dm"] : ["persoonlijk"];
  function kiesTab(naam: string) {
    if (naam === tab) return;
    bewaarScroll();
    // Bij het verlaten van Media onthouden we in welke modus de video speelde
    // en zetten we hem in de pop-out; zo blijft hij doorspelen.
    if (tab === "Media" && videoStatus.id) zetLosseModus(modus);
    window.dispatchEvent(new CustomEvent("gskin2:video-popout"));
    if (naam === "Media") zetMediaBezocht(true);
    if (naam === "Nieuws") zetNieuwsBezocht(true);
    if (naam === "Bewaard") zetBewaardBezocht(true);
    // De €-tab opent standaard op Declaraties; Zorg is de tweede subtab.
    if (naam === "Declareren") zetDeclarerenModus("declaraties");
    onthoudenContextTab = naam;
    zetTab(naam);
  }
  // De volgorde van Media (YouTube/Focus) hoort boven de kolom te zweven,
  // daarom woont de keuze hier en niet in MediaLijst. YouTube is de stand bij de
  // eerste keer; daarna onthoudt de browser de gekozen volgorde.
  const [modus, zetModus] = useState<Kijkmodus>(() => {
    try { return localStorage.getItem("gskin2-youtube-modus") === "focus" ? "focus" : "standaard"; }
    catch { return "standaard"; }
  });
  function kiesModus(nieuw: Kijkmodus) {
    if (nieuw === modus) return;
    bewaarScroll();
    // Wisselen van lijst (YouTube↔Focus) is ook een lijstwissel voor de speler:
    // een spelende video popt uit zodat hij niet stopt door de herlading.
    if (videoStatus.id) zetLosseModus(modus);
    window.dispatchEvent(new CustomEvent("gskin2:video-popout"));
    try { localStorage.setItem("gskin2-youtube-modus", nieuw); } catch {}
    zetModus(nieuw);
  }
  function kiesNieuwsModus(nieuw: NieuwsModus) {
    if (nieuw === actieveNieuwsModus) return;
    bewaarScroll();
    zetBezochtNieuws(vorig => vorig.has(nieuw) ? vorig : new Set([...vorig, nieuw]));
    try { localStorage.setItem("gskin2-nieuws-modus", nieuw); } catch {}
    zetNieuwsModus(nieuw);
  }
  function kiesDeclarerenModus(nieuw: DeclarerenModus) {
    if (nieuw === declarerenModus) return;
    bewaarScroll();
    zetDeclarerenModus(nieuw);
  }
  useEffect(() => {
    const naarMedia = () => { if (tab !== "Media") kiesTab("Media"); };
    window.addEventListener("gskin2:video-popout-naar-kaart", naarMedia);
    return () => window.removeEventListener("gskin2:video-popout-naar-kaart", naarMedia);
  }, [tab]);
  // Buiten de Mac-app (mobiel/website) wordt de DM-lijst alleen geladen als de
  // gebruiker het DM-tabblad opent; geen automatische X-calls.
  useEffect(() => {
    if (macApp) return;
    if (tab !== "Nieuws" || actieveNieuwsModus !== "dm" || dmFetchedAt) return;
    void laadDm(false);
  }, [macApp, tab, actieveNieuwsModus, dmFetchedAt, laadDm]);
  // De native Mac-app ververst DM/replies elke 15 minuten op de achtergrond
  // (ook als Nieuws niet open is) en seint daarna deze gebeurtenis.
  useEffect(() => {
    const bijgewerkt = () => { void laadDm(false); };
    window.addEventListener("gskin2:x-periodiek-ververst", bijgewerkt);
    return () => window.removeEventListener("gskin2:x-periodiek-ververst", bijgewerkt);
  }, [laadDm]);
  // De pop-out mag pas dicht zodra de uitgepopte video zichtbaar is in de
  // juiste lijst (YouTube of Focus). Dan speelt hij daar verder in de kaart.
  useEffect(() => {
    if (tab !== "Media" || !videoStatus.id || !speeltInLosVenster(videoStatus.id)) return;
    if (leesLosseModus() !== modus) return;
    window.dispatchEvent(new CustomEvent("gskin2:video-terug", { detail: { id: videoStatus.id } }));
    zetLosseModus(null);
  }, [tab, modus, videoStatus.id, videoStatus.speelt]);
  // Zolang Media op YouTube staat, laadt de Focus-lijst alvast op de
  // achtergrond (in de broncache), zodat wisselen naar Focus direct toont.
  useEffect(() => {
    if (tab !== "Media" || modus !== "standaard") return;
    const sleutel = broncacheSleutel("Media", account?.email, "focus");
    if (!sleutel) return;
    const c = new AbortController();
    const ontdekQuery=macApp?leesOntdekking(account?.email)?.thema:"";
    fetch("/api/youtube?videos=1&modus=focus"+(ontdekQuery?"&focus_ontdekking="+encodeURIComponent(ontdekQuery):""), { signal: c.signal, cache: "no-store" })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (c.signal.aborted || !Array.isArray(data)) return;
        schrijfBroncache(sleutel, { versie: 7, config: "", items: data as Artikel[], bijgewerkt: Date.now() });
      })
      .catch(() => undefined);
    return () => c.abort();
  }, [tab, modus, account?.email]);
  const nieuws = nieuwsItems(items);
  const inbox = useInbox();
  const ongelezen = new Set(inbox.unreadIds);
  const nieuwNieuws = nieuws.some(item => ongelezen.has(item.conversationId));
  const ongelezenDm = dmGesprekken.some(gesprek => gesprek.unreadCount > 0);
  const nieuwOverig = overigeMailgroepen(items, elders, klok).some(groep =>
    groep.items.some(item => ongelezen.has(item.conversationId)));
  const declaratieTotaal = openDeclaratieTotaal(declareItems);
  // Subtabjes (Media: YouTube/Focus, Nieuws: Persoonlijk/X) gecentreerd onder
  // het actieve tabje, niet onder de kolom.
  const navRef = useRef<HTMLElement>(null);
  const modiRef = useRef<HTMLDivElement>(null);
  const inhoudRef = useRef<HTMLDivElement>(null);
  const scrollPosities = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const knoppen = Array.from(nav.querySelectorAll<HTMLButtonElement>("button"));
    const teken = () => {
      const actief = knoppen.find(knop => knop.getAttribute("aria-pressed") === "true");
      if (!actief) {
        nav.style.setProperty("--context-streep-breedte", "0px");
        return;
      }
      nav.style.setProperty("--context-streep-links", `${actief.offsetLeft}px`);
      nav.style.setProperty("--context-streep-breedte", `${actief.offsetWidth}px`);
    };
    teken();
    const observer = new ResizeObserver(teken);
    observer.observe(nav);
    knoppen.forEach(knop => observer.observe(knop));
    window.addEventListener("resize", teken);
    return () => { observer.disconnect(); window.removeEventListener("resize", teken); };
  }, [tab, thuisBeschikbaar, declaratieTotaal, videoStatus.id, xVideoStatus.id,memosBeschikbaar]);
  const scrollSleutel = () => tab === "Media" ? `Media:${modus}` : tab === "Nieuws" ? `Nieuws:${actieveNieuwsModus}` : tab === "Declareren" ? `Declareren:${declarerenModus}` : tab;
  function bewaarScroll() {
    const el = inhoudRef.current;
    if (!el) return;
    scrollPosities.current.set(scrollSleutel(), el.scrollTop);
  }
  useLayoutEffect(() => {
    const el = inhoudRef.current;
    if (!el) return;
    const doel = scrollPosities.current.get(scrollSleutel()) ?? 0;
    el.scrollTop = doel;
    const raf = requestAnimationFrame(() => {
      if (inhoudRef.current) inhoudRef.current.scrollTop = doel;
    });
    return () => cancelAnimationFrame(raf);
  }, [tab, modus, actieveNieuwsModus, declarerenModus]);
  useLayoutEffect(() => {
    if (tab !== "Media" && tab !== "Nieuws" && tab !== "Declareren") return;
    const modi = modiRef.current;
    const nav = navRef.current;
    if (!modi || !nav) return;
    const pasAan = () => {
      const actief = [...nav.querySelectorAll("button")].find(button =>
        button.getAttribute("aria-pressed") === "true" &&
        (button.textContent?.trim().startsWith(tab) || button.getAttribute("aria-label")?.startsWith(tab)));
      const ouder = modi.offsetParent as HTMLElement | null;
      if (!actief || !ouder) return;
      const midden = actief.offsetLeft + actief.offsetWidth / 2;
      let links = Math.round(midden - modi.offsetWidth / 2);
      if (tab === "Media" && !thuisBeschikbaar) {
        links = 0;
      } else if (tab === "Declareren") {
        const grens = Math.min(ouder.clientWidth, nav.offsetLeft + nav.offsetWidth);
        links = Math.max(0, Math.floor(grens - modi.offsetWidth));
      }
      modi.style.left = `${links}px`;
      modi.style.transform = "none";
    };
    pasAan();
    const observer = new ResizeObserver(pasAan);
    observer.observe(nav);
    if (tab === "Declareren") observer.observe(modi);
    window.addEventListener("resize", pasAan);
    return () => { observer.disconnect(); window.removeEventListener("resize", pasAan); };
  }, [tab, declaratieTotaal, thuisBeschikbaar]);
  return (
    <section className="gskin2-context" aria-label={`Thuis, Backlog, Media, Nieuws${memosBeschikbaar?", Memo’s":""}, Bewaard en Declareren`}>
      <nav ref={navRef} className="atelier-tabs gskin2-context-tabs" aria-label="Context">
        <AnimatePresence initial={false}>
          {thuisBeschikbaar && (
            <motion.button key="Thuis" layout="position" type="button" aria-pressed={tab === "Thuis"}
              initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -14 }}
              transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}
              onClick={() => kiesTab("Thuis")}>Thuis</motion.button>
          )}
        </AnimatePresence>
        {contextTabs.filter(naam => naam !== "Thuis"&&(memosBeschikbaar||naam!=="Notities")).map(naam => (
          <motion.button key={naam} layout="position" type="button" aria-pressed={tab === naam}
            transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}
            onClick={() => kiesTab(naam)}>
          {naam==="Notities"?"Memo’s":naam}
          {naam === "Nieuws" && xVideoStatus.id && (
            <span className="gskin2-media-toggle focus-ring" role="button" tabIndex={0}
              aria-label={xVideoStatus.speelt ? "Video pauzeren" : "Video afspelen"}
              title={xVideoStatus.speelt ? "Video pauzeren" : "Video afspelen"}
              onClick={event => { event.stopPropagation(); wisselXVideoKnop(); }}
              onKeyDown={event => {
                if (event.key === " " || event.key === "Enter") {
                  event.preventDefault(); event.stopPropagation();
                  wisselXVideoKnop();
                }
              }}>
              {xVideoStatus.speelt ? <Play size={11} strokeWidth={2} fill="currentColor" aria-hidden="true" /> : <Pause size={11} strokeWidth={2} fill="currentColor" aria-hidden="true" />}
            </span>
          )}
          {(naam === "Nieuws" && (nieuwNieuws || ongelezenDm) || naam === "Backlog" && nieuwOverig) &&
            <span className="atelier-tab-stip" title="Nieuwe meldingen"><span className="sr-only">Nieuwe meldingen</span></span>}
          {naam === "Media" && videoStatus.id && (
            <span className="gskin2-media-toggle focus-ring" role="button" tabIndex={0}
              aria-label={videoStatus.speelt ? "Video pauzeren" : "Video afspelen"}
              title={videoStatus.speelt ? "Video pauzeren" : "Video afspelen"}
              onClick={event => { event.stopPropagation(); wisselVideo(); }}
              onKeyDown={event => {
                if (event.key === " " || event.key === "Enter") {
                  event.preventDefault(); event.stopPropagation();
                  wisselVideo();
                }
              }}>
              {videoStatus.speelt ? <Play size={11} strokeWidth={2} fill="currentColor" aria-hidden="true" /> : <Pause size={11} strokeWidth={2} fill="currentColor" aria-hidden="true" />}
            </span>
          )}
          </motion.button>
        ))}
        <motion.button layout="position" type="button" aria-pressed={tab === "Bewaard"} aria-label="Bewaard" title="Bewaard"
          transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}
          className="gskin2-context-tab-icoon gskin2-context-archive focus-ring" onClick={() => kiesTab("Bewaard")}>
          <Archive size={15} strokeWidth={1.7} aria-hidden />
        </motion.button>
        <motion.button layout="position" type="button" aria-pressed={tab === "Declareren"}
          aria-label={declaratieTotaal ? `Declareren, ${declaratieTotaal}` : "Declareren"}
          title={declaratieTotaal ? `Declareren: ${declaratieTotaal}` : "Declareren"}
          transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}
          className="gskin2-context-tab-icoon gskin2-context-euro focus-ring" onClick={() => kiesTab("Declareren")}>
          <Euro size={16} strokeWidth={1.7} aria-hidden />
          {declaratieTotaal && <small className="gskin2-context-teller">{declaratieTotaal}</small>}
        </motion.button>
      </nav>
      {(tab === "Media" || tab === "Nieuws" || tab === "Declareren") && <div ref={modiRef} className="gskin2-media-modi" role="tablist"
        aria-label={tab === "Media" ? "Volgorde van de video's" : tab === "Nieuws" ? "Nieuws" : "Declaraties en Zorg"}>
        {tab === "Media"
          ? (["standaard","focus"] as const).map(naam => <button key={naam} type="button" role="tab"
              aria-selected={modus===naam} className="focus-ring" onClick={() => kiesModus(naam)}>
              {naam === "standaard" ? "YouTube" : "Focus"}
            </button>)
          : tab === "Nieuws"
          ? nieuwsTabs.map(naam => {
              const stip = naam === "persoonlijk" ? nieuwNieuws : naam === "dm" ? ongelezenDm : false;
              return <button key={naam} type="button" role="tab"
                aria-selected={actieveNieuwsModus===naam} className="focus-ring"
                aria-label={naam === "x" ? "X" : naam === "replies" ? "Replies" : undefined}
                title={naam === "x" ? "X" : naam === "replies" ? "Replies" : undefined}
                onClick={() => kiesNieuwsModus(naam)}>
                {naam === "persoonlijk" ? "Persoonlijk" : naam === "x" ? <XLogo size={11} className="gskin2-subtab-x" /> : naam === "replies" ? <Reply size={14} strokeWidth={1.8} aria-hidden /> : "DM"}
                {stip && <span className="atelier-tab-stip" title={naam === "dm" ? "Ongelezen DM's" : "Ongelezen mail"}><span className="sr-only">{naam === "dm" ? "Ongelezen DM's" : "Ongelezen mail"}</span></span>}
              </button>;
            })
          : (["declaraties","zorg"] as const).map(naam => <button key={naam} type="button" role="tab"
              aria-selected={declarerenModus===naam} className="focus-ring" onClick={() => kiesDeclarerenModus(naam)}>
              {naam === "declaraties" ? "Declaraties" : "Zorg"}
            </button>)}
      </div>}
      <div ref={inhoudRef} className="gskin2-context-inhoud" inert={gedimd}>
        {tab === "Thuis" && thuisBeschikbaar && (thuis || hueDebug) && <ThuisPaneel verbinding={thuis ?? LEGE_THUIS_VERBINDING}/>}
        {/* Laat de lijst (en het videoframe) gemonteerd tijdens tabwissels, zodat
            er geen herlading is en een spelende video gewoon doorspeelt. */}
        {(tab === "Media" || mediaBezocht) && <div hidden={tab !== "Media"} className="gskin2-media-lijst">
          <MediaLijst key={account?.email} modus={modus} zichtbaar={tab === "Media"} />
        </div>}
        {(tab === "Nieuws" || nieuwsBezocht) && <div hidden={tab !== "Nieuws"}>
          {(actieveNieuwsModus === "persoonlijk" || bezochtNieuws.has("persoonlijk")) && <div hidden={actieveNieuwsModus !== "persoonlijk"} className="postvak">
            {nieuws.length > 0
              ? <PostGroepen dag posts={nieuws.map(item => ({id:item.conversationId,tijd:verzonden[item.counterpartyMessageId || item.sourceMessageId] ?? datumVan(item.receivedAt),
                  inhoud:<Uitklapper key={item.counterpartyMessageId || item.sourceMessageId} item={item} nieuws opDatum={opDatum}
                  inline={{ open: nieuwsOpen === item.conversationId, wissel: () => zetNieuwsOpen(vorig => vorig === item.conversationId ? null : item.conversationId) }} />}))}/>
              : <div className="gskin-x-leeg gskin-x-leeg-nieuws"><p>Je hebt alles gelezen</p></div>}
          </div>}
          {xGekoppeld && (actieveNieuwsModus === "x" || bezochtNieuws.has("x")) && <div hidden={actieveNieuwsModus !== "x"} className="gskin-x-nieuws">
            <XTimeline key={`x-timeline:${account?.email ?? ""}`} />
          </div>}
          {xGekoppeld && (actieveNieuwsModus === "replies" || bezochtNieuws.has("replies")) && <div hidden={actieveNieuwsModus !== "replies"} className="gskin-x-nieuws">
            <XReplies key={`x-replies:${account?.email ?? ""}`} />
          </div>}
          {xGekoppeld && (actieveNieuwsModus === "dm" || bezochtNieuws.has("dm")) && <div hidden={actieveNieuwsModus !== "dm"} className="gskin-x-nieuws">
            <XDM key={`x-dm:${account?.email ?? ""}`} />
          </div>}
        </div>}
        {memosBeschikbaar&&tab === "Notities"&&account?.email&&<NotitiesArchief key={account.email} account={account.email} zichtbaar={zichtbaar&&!gedimd} native={desktop}/>}
        {tab === "Backlog" && <Overig items={items} elders={elders} klok={klok} />}
        {(tab === "Bewaard" || bewaardBezocht) && <div hidden={tab !== "Bewaard"}>
          <Bewaard items={items} />
        </div>}
        {tab === "Declareren" && <Declareren items={declareItems} modus={declarerenModus}/>}
      </div>
    </section>
  );
}
