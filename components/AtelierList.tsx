"use client";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { MailAssessment } from "@/lib/agent/types";
import { MailAntwoordOnder } from "./AtelierContent";
import { AtelierDetail, partUrl, type MailPart } from "./AtelierDetail";
import { DocxPreview } from "./DocxPreview";
import { InvoicePreview } from "./InvoicePreview";
import { startOfLogicalDay } from "@/lib/day-boundary";
import { betaalTekst, declareerTekst, heeftGeenActie, informatieLabel, schoneActie, veiligheidsActie } from "@/lib/actie-tekst";
import { haalHandtekening, handtekeningUitCache } from "@/lib/handtekening";
import { AnimatePresence, motion } from "framer-motion";
import { Archive, ExternalLink, Paperclip, Trash2 } from "lucide-react";
import { SparklesIcon, escapeHtml } from "./NewMailSheet";

type Events = {
  onDraft:(item:MailAssessment)=>void;
  onUpdate?:(item:MailAssessment)=>void;
  onRemove?:(id:string,action:"archive"|"trash")=>void;
  /** Terugzetten als de server de actie niet accepteert. */
  onTerug?:(item:MailAssessment)=>void;
};
export function atelierActietitel(item: MailAssessment) {
  return (declareerTekst(item) ?? veiligheidsActie(item) ?? betaalTekst(item) ?? (heeftGeenActie(item) ? informatieLabel(item) : (schoneActie(item.nextAction) || "Ter informatie")));
}

/** Bij de FBTO-premiebrief is er geen antwoord van Daniel nodig. Verberg
 * eventuele oude concepten die nog in de opgeslagen beoordeling staan. */
function heeftAntwoordconcept(item: MailAssessment) {
  const fbto = /\bfbto\b/i.test(`${item.from} ${item.fromEmail} ${item.invoice?.supplier ?? ""}`);
  return Boolean(item.draftReply?.trim() && !item.sentAt && !fbto);
}

export function Panel({item,onDoorsturen,onUpdate,onRemove,onTerug,inline,bijlagenBekijken,documentvel,actiesDoel,onActie,onFout}:Omit<Events,"onDraft"> & {
  onDoorsturen?:(event:React.MouseEvent<HTMLButtonElement>)=>void;
  item:MailAssessment;inline?:boolean;bijlagenBekijken?:boolean;documentvel?:boolean;actiesDoel?:HTMLElement|null;onActie?:()=>void;onFout?:(bericht:string)=>void;
}) {
  // Voorkom dat elke keer dat je de kaart openklapt opnieuw het model wordt
  // aangeroepen voor een scan zonder regels.
  const reedsGeprobeerd = useRef(false);
  const id = item.counterpartyMessageId || item.sourceMessageId;
  const [parts,setParts] = useState<MailPart[]>([]);
  const [bijlagenFout,zetBijlagenFout] = useState(false);
  const [bijlage,zetBijlage] = useState<MailPart | null>(null);
  const bijlageDialoog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialoog = bijlageDialoog.current;
    if (!bijlage || !dialoog) return;
    dialoog.showModal();
  }, [bijlage]);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  // Na "Markeer als betaald" verschijnen de knoppen niet terug: op dezelfde
  // regel komt de vraag of de factuur gedeclareerd moet worden.
  const [declareVraag,setDeclareVraag] = useState(false);
  // Oude scans hebben soms geen factuurregels opgeslagen. Die vullen we hier
  // één keer aan, zodat de line items bij het beoordelen niet ontbreken.
  useEffect(() => {
    if (item.bonnetje || item.source !== "scan" || !item.invoice || item.invoice.lines?.length) return;
    if (reedsGeprobeerd.current) return;
    reedsGeprobeerd.current = true;
    let alive = true;
    void (async () => {
      try {
        const response = await fetch("/api/scan/details", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId: item.conversationId }),
        });
        if (!response.ok) return;
        const data = (await response.json()) as { item?: MailAssessment };
        if (alive && data.item) onUpdate?.(data.item);
      } catch {
        // Dan blijven de regels ontbreken; de originele scan staat eronder.
      }
    })();
    return () => { alive = false; };
  }, [item.conversationId, item.source, item.invoice, onUpdate]);
  useEffect(() => {
    if (item.source === "scan" || !id || item.mailbox === "fixtures") return;
    const controller = new AbortController();
    zetBijlagenFout(false);
    const params = new URLSearchParams({id});
    if (bijlagenBekijken) params.set("gesprek","1");
    fetch("/api/gmail/berichtdelen?" + params,{signal:controller.signal})
      .then(async r => {
        if (!r.ok) throw Error();
        const delen = await r.json();
        if (!controller.signal.aborted) setParts(delen);
      }).catch(() => {if (!controller.signal.aborted) zetBijlagenFout(true);});
    return () => controller.abort();
  },[id,item.source,item.mailbox,bijlagenBekijken]);
  async function change(_label:string, values:Record<string,unknown>, action?:"archive"|"trash") {
    // Geen browser-bevestiging: de actie gaat direct door en is via de
    // meldingen (ongedaan maken) terug te draaien.
    if (busy) return;
    // Eerst meteen visueel afhandelen (kaart weg), daarna pas de server.
    if (action) {
      onRemove?.(item.conversationId, action);
      onActie?.();
      try {
        const r = await fetch("/api/gmail/action",{
          method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({conversationId:item.conversationId,...values,action})
        });
        const result = await r.json();
        if (!r.ok || !result.ok) throw new Error(result.error || "Wijziging mislukt.");
      } catch (e) {
        onTerug?.(item);
        setError(e instanceof Error ? e.message : "Wijziging mislukt.");
      }
      return;
    }
    setBusy(true);setError("");
    try {
      const r = await fetch("/api/inbox",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({conversationId:item.conversationId,...values})
      });
      const result = await r.json();
      if (!r.ok || !result.ok) throw new Error(result.error || "Wijziging mislukt.");
      if (result.item) onUpdate?.(result.item);
      onActie?.();
    } catch (e) {setError(e instanceof Error ? e.message : "Wijziging mislukt.");}
    finally {setBusy(false);}
  }
  // Bewaren is meteen zichtbaar; de administratie (en het AI-oordeel of het
  // gesprek klaar is) draait op de achtergrond, zodat de klik niet blokkeert.
  async function bewaarOptimistisch() {
    if (busy) return;
    const wordtBewaard = !item.savedAt;
    onUpdate?.({ ...item, savedAt: wordtBewaard ? new Date().toISOString() : undefined });
    onActie?.();
    try {
      const r = await fetch("/api/inbox", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: item.conversationId, saved: wordtBewaard }),
      });
      const result = await r.json();
      if (!r.ok || !result.ok) throw new Error(result.error || "Wijziging mislukt.");
      if (result.item) onUpdate?.(result.item);
    } catch (e) {
      onUpdate?.(item);
      setError(e instanceof Error ? e.message : "Wijziging mislukt.");
    }
  }
  function markeerBetaald() {
    if (busy) return;
    // Nog niets opslaan: eerst de vraag tonen. Anders verdwijnt de kaart al
    // uit de lijst voordat de keuze gemaakt is.
    setDeclareVraag(true);
  }

  function kiesDeclareren(ja: boolean) {
    if (busy) return;
    setBusy(true);setError("");
    setDeclareVraag(false);
    const nu = new Date().toISOString();
    // Meteen visueel: de factuur is betaald en verdwijnt uit de actieve lijst;
    // bij "Ja" staat hij direct onder Declareren. De server volgt op de
    // achtergrond, zodat de klik nooit hoeft te wachten op Gmail of opslag.
    onUpdate?.({
      ...item,
      paidAt: item.paidAt ?? nu,
      handledByUser: true,
      handledAt: item.handledAt ?? nu,
      declaration: ja ? "pending" : item.declaration,
      invoice: item.invoice ? { ...item.invoice, paymentStatus: "paid_confirmed" } : item.invoice,
    });
    onRemove?.(item.conversationId, "archive");
    onActie?.();
    void (async () => {
      let betaaldGelukt = false;
      try {
        const betaald = await fetch("/api/inbox",{method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({conversationId:item.conversationId,paid:true})});
        const betaaldData = await betaald.json().catch(() => null) as {ok?:boolean;error?:string} | null;
        if (!betaald.ok || !betaaldData?.ok) throw new Error(betaaldData?.error || "Wijziging mislukt.");
        betaaldGelukt = true;
        if (ja) {
          const r = await fetch("/api/inbox",{method:"POST",headers:{"Content-Type":"application/json"},
            body:JSON.stringify({conversationId:item.conversationId,declaration:"pending"})});
          const result = await r.json().catch(() => null) as {ok?:boolean;error?:string} | null;
          if (!r.ok || !result?.ok) throw new Error(result?.error || "Declareren mislukt.");
        }
        // Een scan heeft geen Gmail-bericht: de kaart is al betaald en
        // afgehandeld via /api/inbox en hoort niet in de Gmail-archiefactie.
        if (item.source !== "scan") {
          const arch = await fetch("/api/gmail/action",{method:"POST",headers:{"Content-Type":"application/json"},
            body:JSON.stringify({conversationId:item.conversationId,action:"archive"})});
          if (!arch.ok) {
            const result = await arch.json().catch(() => null) as {error?:string} | null;
            throw new Error(result?.error || "Archiveren mislukt.");
          }
        }
      } catch (e) {
        // Alleen als het als-betaald markeren zelf mislukte de oude kaart
        // terugzetten; anders blijft de factuur betaald/verdwenen en herstelt
        // een volgende sync de rest.
        if (!betaaldGelukt) onTerug?.(item);
        setError(e instanceof Error ? e.message : "Actie mislukt.");
      } finally {setBusy(false);}
    })();
  }

  async function declareerKlaar() {
    if (busy) return;
    // Eerst visueel: de kaart gaat meteen weg (uit Declareren) of naar archief.
    onUpdate?.({...item, declaration:"declared"});
    if (item.source !== "scan") onRemove?.(item.conversationId,"archive");
    setBusy(true);setError("");
    try {
      const r = await fetch("/api/inbox",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({conversationId:item.conversationId,declaration:"declared"})});
      const result = await r.json();
      if (!r.ok || !result.ok) throw new Error(result.error || "Declareren mislukt.");
      if (item.source !== "scan") {
        const arch = await fetch("/api/gmail/action",{method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({conversationId:item.conversationId,action:"archive"})});
        if (!arch.ok) {
          const antwoord = await arch.json().catch(() => null) as {error?:string} | null;
          throw new Error(antwoord?.error || "Archiveren mislukt.");
        }
      }
      if (result.item) onUpdate?.(result.item);
      onActie?.();
    } catch (e) {
      onTerug?.(item);
      setError(e instanceof Error ? e.message : "Actie mislukt.");
    }
    finally {setBusy(false);}
  }

  const payable = item.invoice && !item.incasso && !item.paidAt && item.invoice.paymentStatus !== "paid_confirmed";
  const inDeclareren = item.declaration === "pending";
  // Voor Declareren haalt Download de originele factuur op: de scan, of de
  // pdf-bijlage van de mail (ook als die niet in de berichtdelen zat).
  const downloadHref = item.scanFilePath
    ? `/api/scan/${encodeURIComponent(item.conversationId)}/file?download=1`
    : `/api/gmail/bijlage?conversationId=${encodeURIComponent(item.conversationId)}`;
  const downloadNaam = item.scanFileName ?? undefined;
  const bijlagen = parts.filter(p=>!p.inline);
  const draft = heeftAntwoordconcept(item);
  const [antwoord,zetAntwoord] = useState(false);
  const editor = useRef<HTMLDivElement>(null);
  const mailActies = documentvel && item.mailbox === "gmail" && item.source !== "scan";
  const actions = declareVraag ? (
    <fieldset disabled={busy} className="atelier-actions atelier-declare-vraag">
      <span className="atelier-declare-tekst">Declareren?</span>
      <button className="primary" onClick={()=>void kiesDeclareren(true)}>Ja</button>
      <button onClick={()=>void kiesDeclareren(false)}>Nee</button>
      {error && <p role="alert">{error}</p>}
    </fieldset>
  ) : <><fieldset disabled={busy} className="atelier-actions">
    {inDeclareren ? <>
      <button className="primary" onClick={()=>void declareerKlaar()}>Gedeclareerd</button>
      {downloadHref && <a download={downloadNaam} href={downloadHref} aria-label={`Download ${downloadNaam ?? "bestand"}`} title={`Download ${downloadNaam ?? "bestand"}`}><Paperclip size={15} strokeWidth={1.7} aria-hidden="true" /></a>}
    </> : <>
        {item.source !== "scan" && <>
        {mailActies && <>
          <button type="button" className={antwoord ? "primary" : ""} aria-pressed={antwoord} onClick={()=>{
            if (editor.current) editor.current.focus();
            else zetAntwoord(true);
          }}>Antwoord</button>
          <button type="button" onClick={onDoorsturen}>Doorsturen</button>
        </>}
        <button className={payable || draft || antwoord ? "" : "primary"} onClick={()=>change("Archiveren",{},"archive")}>Archiveren</button>
        <button type="button" onClick={()=>change("Verwijderen",{},"trash")} aria-label="Verwijderen" title="Verwijderen"><Trash2 size={15} strokeWidth={1.7} aria-hidden="true" /></button>
      </>}
      {bijlagenBekijken && bijlagenFout && <p role="status" className="atelier-bijlagen-fout">Bijlagen konden niet worden opgehaald.</p>}
      <span className="atelier-acties-rechts">
        {!inDeclareren && payable && <button className="primary" onClick={()=>void markeerBetaald()}>Betaald</button>}
        {bijlagenBekijken && bijlagen.map(p=>
          <button key={`${p.messageId ?? id}:${p.part}`} type="button" title={p.name} aria-label={`Bekijk bijlage: ${p.name}`}
            aria-haspopup="dialog" onClick={()=>zetBijlage(p)}><Paperclip size={15} strokeWidth={1.7} aria-hidden="true" /></button>)}
        {!bijlagenBekijken && bijlagen.map(p=><a key={p.part} download={p.name} href={partUrl(id,p.part)} aria-label={`Download ${p.name}`} title={`Download ${p.name}`}><Paperclip size={15} strokeWidth={1.7} aria-hidden="true" /></a>)}
        {item.scanFilePath && <a download={item.scanFileName} href={`/api/scan/${encodeURIComponent(item.conversationId)}/file`} aria-label={`Download ${item.scanFileName ?? "bestand"}`} title={`Download ${item.scanFileName ?? "bestand"}`}><Paperclip size={15} strokeWidth={1.7} aria-hidden="true" /></a>}
        {inline && item.mailbox === "gmail" &&
          <button type="button" className="focus-ring" aria-label="Openen in Gmail" title="Openen in Gmail"
            onClick={() => window.open("https://mail.google.com/mail/#all/" + encodeURIComponent(item.conversationId), "_blank", "noopener,noreferrer")}>
            <ExternalLink size={15} strokeWidth={1.7} aria-hidden="true" />
          </button>}
        <button type="button" aria-label={item.savedAt ? "Uit bewaarden verwijderen" : "Bewaren"}
          title={item.savedAt ? "Uit bewaarden verwijderen" : "Bewaren"} aria-pressed={Boolean(item.savedAt)}
          onClick={()=>void bewaarOptimistisch()}><Archive size={15} strokeWidth={1.7} aria-hidden="true" /></button>
      </span>
    </>}</fieldset>{error && <p role="alert">{error}</p>}</>;
  const concept = draft || antwoord
    ? <ConceptVak item={item} editor={editor} onUpdate={onUpdate}
        sluitAntwoord={antwoord && !draft ? ()=>zetAntwoord(false) : undefined}
        onVerstuurd={(verstuurd) => {
          onUpdate?.(verstuurd);
          onRemove?.(item.conversationId, "archive");
          onActie?.();
        }}
        onTerug={onTerug} onFout={onFout}/>
    : undefined;
  const bediening = <>{actions}</>;
  const acties = documentvel
    ? (actiesDoel ? createPortal(<footer className="gskin2-document-acties">{bediening}</footer>, actiesDoel) : null)
    : bediening;
  return <><AtelierDetail item={item} toonBeelden={inline && item.category === "newsletter"} documentvel={documentvel}
    actions={acties}
    parts={parts} concept={concept}/>
    {bijlage && <dialog className="atelier-bijlage-dialoog" ref={bijlageDialoog} aria-label={bijlage.name}
      onClose={()=>zetBijlage(null)} onClick={event=>{if(event.target===event.currentTarget) event.currentTarget.close();}}>
      <div>
        <header>
          <strong>{bijlage.name}</strong>
          <a download={bijlage.name} href={partUrl(bijlage.messageId ?? id,bijlage.part)}>Download</a>
          <form method="dialog"><button type="submit" autoFocus>Sluiten ×</button></form>
        </header>
        {bijlage.preview === "docx" ? <DocxPreview url={partUrl(bijlage.messageId ?? id,bijlage.part,true)} /> :
          bijlage.preview === "image" ? <img src={partUrl(bijlage.messageId ?? id,bijlage.part,true)} alt={bijlage.name} /> :
          bijlage.preview === "pdf" ? <InvoicePreview url={partUrl(bijlage.messageId ?? id,bijlage.part,true)} title={bijlage.name} allePaginas /> :
          bijlage.preview ? <iframe title={bijlage.name} src={partUrl(bijlage.messageId ?? id,bijlage.part,true)} /> :
          <p>Voor dit bestandstype is geen voorbeeld beschikbaar. Je kunt de bijlage downloaden.</p>}
      </div>
    </dialog>}
  </>;
}

/** Het concept-antwoord, direct onder de preview van de mail. */
function ConceptVak({item, onUpdate, editor, sluitAntwoord, onVerstuurd, onTerug, onFout}:{item:MailAssessment;
  editor:React.RefObject<HTMLDivElement|null>; sluitAntwoord?:()=>void; onUpdate?:(item:MailAssessment)=>void;
  onVerstuurd?:(item:MailAssessment)=>void; onTerug?:(item:MailAssessment)=>void; onFout?:(bericht:string)=>void}) {
  // Eén doorlopend bewerkbaar veld: het concept bovenaan, daaronder (met een
  // witregel) de handtekening. Je kunt met de cursor van de tekst naar de
  // handtekening en die ook aanpassen.
  const [handtekening, setHandtekening] = useState<string | null>(() => handtekeningUitCache());
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState("");
  const [bijlagen, setBijlagen] = useState<File[]>([]);
  const [sleep, setSleep] = useState(false);
  const [spellBezig, zetSpellBezig] = useState(false);
  const [antwoordLeeg, zetAntwoordLeeg] = useState(true);
  const [sluitend, zetSluitend] = useState(false);
  const [openend, zetOpenend] = useState(false);
  const sectie = useRef<HTMLElement | null>(null);
  const sluitTimer = useRef<number | null>(null);
  const sluitRaf = useRef<number | null>(null);
  const openTimer = useRef<number | null>(null);
  const openRaf = useRef<number | null>(null);
  const openAnimatie = useRef(false);
  const antwoordOnder = useContext(MailAntwoordOnder);
  const vastOnder = sluitAntwoord ? antwoordOnder : null;
  const veld = editor;
  const bestandInvoer = useRef<HTMLInputElement>(null);
  useEffect(() => () => {
    if (sluitTimer.current) window.clearTimeout(sluitTimer.current);
    if (sluitRaf.current) cancelAnimationFrame(sluitRaf.current);
  }, []);
  useEffect(() => {
    if (!openend) return;
    const el = sectie.current;
    const vak = el?.closest<HTMLElement>(".gskin2-mail-scroll");
    if (!el || !vak) {
      zetOpenend(false);
      return;
    }
    const start = performance.now();
    const duur = 220;
    const naarBodem = () => {
      if (el.isConnected) vak.scrollTop = Math.max(0, vak.scrollHeight - vak.clientHeight);
    };
    const volg = () => {
      naarBodem();
      if (performance.now() - start < duur) openRaf.current = requestAnimationFrame(volg);
      else openRaf.current = null;
    };
    openRaf.current = requestAnimationFrame(volg);
    openTimer.current = window.setTimeout(() => {
      openTimer.current = null;
      if (openRaf.current) cancelAnimationFrame(openRaf.current);
      openRaf.current = null;
      zetOpenend(false);
      requestAnimationFrame(() => {
        naarBodem();
        requestAnimationFrame(naarBodem);
      });
    }, duur + 15);
    return () => {
      if (openTimer.current) { window.clearTimeout(openTimer.current); openTimer.current = null; }
      if (openRaf.current) { cancelAnimationFrame(openRaf.current); openRaf.current = null; }
    };
  }, [openend]);
  /** Alleen de getypte antwoordtekst, zonder handtekening. */
  const antwoordTekst = (element: HTMLElement) => {
    const kloon = element.cloneNode(true) as HTMLElement;
    kloon.querySelectorAll("[data-handtekening],[data-doorgestuurd]").forEach(blok => blok.remove());
    return kloon.innerText;
  };

  // Bestanden toevoegen, zoals in de "Nieuwe mail"-sheet: kiezen of slepen.
  const voegToe = (files: FileList | null) => {
    setBijlagen((huidig) => [...huidig, ...Array.from(files ?? [])].slice(0, 10));
    if (bestandInvoer.current) bestandInvoer.current.value = "";
  };

  useEffect(() => {
    if (handtekening !== null) return;
    void haalHandtekening().then((signatuur) => setHandtekening(signatuur));
  }, [handtekening]);

  // Eenmalig vullen: concept + witregel + handtekening, in hetzelfde veld.
  useLayoutEffect(() => {
    const el = veld.current;
    if (!el || handtekening === null || el.dataset.gevuld) return;
    const esc = (regel: string) => regel.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const concept = (sluitAntwoord ? "" : item.draftReply ?? "").split("\n").map(esc).join("<br>");
    el.innerHTML = concept + "<br><br>" + (handtekening ? `<div data-handtekening="1">${handtekening}</div>` : "");
    el.dataset.gevuld = "1";
    zetAntwoordLeeg(!antwoordTekst(el).trim());
    if (sluitAntwoord) {
      el.focus({preventScroll:true});
      window.getSelection()?.collapse(el,0);
      const vak = el.closest<HTMLElement>(".gskin2-mail-scroll");
      const antwoord = el.closest<HTMLElement>(".atelier-concept");
      if (vak && antwoord) {
        if (matchMedia("(prefers-reduced-motion: reduce)").matches || openAnimatie.current) {
          if (!openAnimatie.current) vak.scrollTo({top: antwoord.offsetTop, behavior:"instant"});
        } else {
          openAnimatie.current = true;
          const stijl = getComputedStyle(antwoord);
          antwoord.style.setProperty("--concept-hoogte", `${antwoord.getBoundingClientRect().height}px`);
          antwoord.style.setProperty("--concept-pad-top", stijl.paddingTop);
          antwoord.style.setProperty("--concept-pad-bottom", stijl.paddingBottom);
          zetOpenend(true);
        }
      }
    }
    // Het concept in het font (en de grootte) van de eerste regel van de
    // handtekening; de handtekening zelf houdt zijn eigen opmaak en grootte.
    // Het concept houdt zijn eigen font en grootte (uit de CSS van het veld);
    // de handtekening eronder houdt de opmaak die erin zit.
  }, [handtekening, item.draftReply, sluitAntwoord, veld]);

  function sluitVak() {
    if (!sluitAntwoord || sluitend) return;
    if (openTimer.current) { window.clearTimeout(openTimer.current); openTimer.current = null; }
    if (openRaf.current) { cancelAnimationFrame(openRaf.current); openRaf.current = null; }
    if (openend) zetOpenend(false);
    const el = sectie.current;
    const vak = el?.closest<HTMLElement>(".gskin2-mail-scroll");
    if (!el || !vak || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      sluitAntwoord();
      return;
    }
    const stijl = getComputedStyle(el);
    el.style.setProperty("--concept-hoogte", `${el.getBoundingClientRect().height}px`);
    el.style.setProperty("--concept-pad-top", stijl.paddingTop);
    el.style.setProperty("--concept-pad-bottom", stijl.paddingBottom);
    const aanBodem = vak.scrollHeight - vak.clientHeight - vak.scrollTop <= 4;
    zetSluitend(true);
    const start = performance.now();
    const duur = 220;
    const volg = () => {
      if (aanBodem) vak.scrollTop = Math.max(0, vak.scrollHeight - vak.clientHeight);
      if (performance.now() - start < duur) sluitRaf.current = requestAnimationFrame(volg);
      else sluitRaf.current = null;
    };
    sluitRaf.current = requestAnimationFrame(volg);
    sluitTimer.current = window.setTimeout(() => {
      sluitTimer.current = null;
      if (sluitRaf.current) cancelAnimationFrame(sluitRaf.current);
      sluitRaf.current = null;
      sluitAntwoord();
    }, duur + 15);
  }

  async function corrigeer() {
    const element = veld.current;
    if (!element || spellBezig) return;
    const platte = antwoordTekst(element);
    if (!platte.trim()) return;
    zetSpellBezig(true);
    setFout("");
    try {
      const response = await fetch("/api/agent/spell", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: platte }),
      });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; text?: string; error?: string } | null;
      if (!response.ok || !data?.ok || !data.text) {
        setFout(data?.error ?? "De AI kon de tekst niet nakijken.");
        return;
      }
      const vast = Array.from(element.children).filter(kind =>
        kind.matches("[data-handtekening],[data-doorgestuurd]"));
      const anker = vast[0] ?? null;
      for (const kind of Array.from(element.childNodes)) {
        if (!vast.includes(kind as Element)) element.removeChild(kind);
      }
      const nieuw = document.createElement("div");
      nieuw.innerHTML = escapeHtml(data.text);
      const eersteVast = anker?.parentNode === element ? anker : null;
      for (const knoop of Array.from(nieuw.childNodes)) element.insertBefore(knoop, eersteVast);
      zetAntwoordLeeg(!data.text.trim());
    } catch {
      setFout("De AI kon de tekst niet nakijken.");
    } finally {
      zetSpellBezig(false);
    }
  }

  function verstuur() {
    const el = veld.current;
    if (bezig || !el) return;
    if (sluitAntwoord) {
      const kopie = el.cloneNode(true) as HTMLElement;
      kopie.querySelector("[data-handtekening]")?.remove();
      if (!kopie.textContent?.trim()) { setFout("Schrijf eerst een antwoord."); return; }
    }
    const tekst = el.innerText.trim();
    if (!tekst) return;
    const vorm = new FormData();
    vorm.set("conversationId", item.conversationId);
    vorm.set("body", tekst);
    // De HTML van het veld bevat al concept én handtekening.
    vorm.set("html", `<div>${el.innerHTML}</div>`);
    vorm.set("signature", "included");
    for (const bestand of bijlagen) vorm.append("files", bestand);
    const nu = new Date().toISOString();
    const verstuurd: MailAssessment = {
      ...item,
      sentAt: nu,
      handledByUser: true,
      handledAt: nu,
      needsAttention: false,
      attentionReason: undefined,
      draftReply: undefined,
      preparedAction: undefined,
    };
    setBezig(true); setFout("");
    void (async () => {
      try {
        const response = await fetch("/api/agent/send", { method: "POST", body: vorm });
        const data = (await response.json().catch(() => null)) as { ok?:boolean; error?:string } | null;
        if (!response.ok || !data?.ok) throw new Error(data?.error || "Versturen mislukte.");
      } catch (e) {
        onTerug?.(item);
        const bericht = e instanceof Error ? e.message : "Versturen mislukte.";
        setFout(bericht);
        onFout?.(bericht);
        setBezig(false);
      }
    })();
    sluitAntwoord?.();
    onVerstuurd?.(verstuurd);
  }

  const knoppen = (
    <div className="atelier-concept-onder">
          <div className="atelier-concept-bijlagen">
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setSleep(true);
            }}
            onDragLeave={() => setSleep(false)}
            onDrop={(event) => {
              event.preventDefault();
              setSleep(false);
              voegToe(event.dataTransfer.files);
            }}
            className={`flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-4 text-center transition-colors ${
              sleep ? "border-[var(--blue)] bg-[var(--blue-soft)]" : "border-[var(--line)] bg-white"
            }`}
          >
            <p className="text-[12px] text-[var(--muted)]">Sleep bestanden hierheen, maximaal 25MB</p>
            <button
              type="button"
              onClick={() => bestandInvoer.current?.click()}
              className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[12px]"
            >
              Kies bestanden
            </button>
            <input ref={bestandInvoer} type="file" multiple className="hidden" onChange={(event) => voegToe(event.target.files)} />
            {bijlagen.length > 0 ? (
              <ul className="mt-1 max-h-[90px] w-full space-y-1 overflow-y-auto text-left text-[12px] text-[var(--ink)]">
                {bijlagen.map((bestand, index) => (
                  <li key={`${bestand.name}-${index}`} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate">{bestand.name}</span>
                    <button
                      type="button"
                      aria-label={`${bestand.name} verwijderen`}
                      onClick={() => setBijlagen((huidig) => huidig.filter((_, i) => i !== index))}
                      className="shrink-0 text-[var(--muted)]"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          </div>
          <fieldset className="atelier-actions" style={{justifyContent:"center"}}>
            <button className="primary" onClick={()=>void verstuur()} disabled={bezig}>{bezig ? "Versturen…" : "Verstuur"}</button>
          </fieldset>
          </div>
  );

  return <section ref={sectie} className={"atelier-concept gskin2-mailpapier" + (sluitend ? " is-sluitend" : "") + (openend ? " is-openend" : "")} data-antwoord={!!sluitAntwoord && handtekening !== null}>
    <small className="atelier-concept-kop" style={{display:"flex",alignItems:"center",justifyContent:"space-between"}}>{sluitAntwoord ? "Antwoord" : "Concept"}
      <button type="button" aria-label={sluitAntwoord?"Antwoord sluiten":"Concept verwijderen"} title={sluitAntwoord?"Antwoord sluiten":"Concept verwijderen"} disabled={bezig || sluitend}
        style={{fontSize:20,lineHeight:1,width:24,height:24,cursor:"pointer",color:"inherit"}}
        onClick={() => {
          if (sluitAntwoord) { sluitVak(); return; }
          // Direct wegklikken: de administratieve afhandeling draait op de
          // achtergrond, de kaart verdwijnt meteen uit beeld.
          onUpdate?.({ ...item, draftReply: undefined, preparedAction: undefined });
          void fetch("/api/inbox", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "discardDraft", conversationId: item.conversationId, sourceMessageId: item.sourceMessageId }),
          }).catch(() => undefined);
        }}>×</button>
    </small>
    {handtekening === null
      ? <p className="atelier-concept-notitie">Concept laden…</p>
      : <div className="atelier-concept-body">
          <div className="atelier-concept-scroll">
            <div className="atelier-concept-editor">
              <div className="atelier-concept-acties">
                <button type="button" onClick={() => void corrigeer()} disabled={spellBezig || antwoordLeeg}
                  aria-label="Spelfouten verbeteren" title="Spelfouten verbeteren"
                  className="atelier-concept-ai glass-chip focus-ring grid h-8 w-8 place-items-center rounded-full text-[var(--ink)] disabled:opacity-50">
                  {spellBezig ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                      <path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" />
                    </svg>
                  ) : (
                    <SparklesIcon />
                  )}
                </button>
              </div>
              <div ref={veld} className="atelier-concept-veld min-w-0 flex-1" contentEditable role="textbox" aria-multiline="true"
                aria-label="Concept antwoord" suppressContentEditableWarning
                onInput={(event) => { zetAntwoordLeeg(!antwoordTekst(event.currentTarget).trim()); }}/>
            </div>
          </div>
          {vastOnder ? createPortal(knoppen, vastOnder) : knoppen}
        </div>}
    {fout && <p role="alert" className="atelier-concept-notitie">{fout}</p>}
  </section>;
}

/** De datum waarop de mail binnenkwam, kort: "27 nov 2026". */
function ontvangenLabel(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
}

export function deadlineLabel(value:string) {
  const date = new Date(value.slice(0,10) + "T12:00:00");
  if (!Number.isFinite(date.getTime())) return value;
  // "Vandaag" volgt de 05:00-dagwissel, niet middernacht.
  const today = startOfLogicalDay();
  today.setHours(12,0,0,0);
  const dagen = Math.round((today.getTime()-date.getTime()) / 86400000);
  // Vanaf drie dagen voor de deadline telt de kaart af; daar voorbij toont hij
  // gewoon de datum.
  if (dagen > 0) return dagen === 1 ? "1 dag te laat" : dagen + " dagen te laat";
  if (dagen === 0) return "Vandaag";
  const teGaan = -dagen;
  if (teGaan <= 3) return "Binnen " + teGaan + (teGaan === 1 ? " dag" : " dagen");
  return date.toLocaleDateString("nl-NL",{day:"numeric",month:"long"});
}

export function AtelierList({items,empty,onSeen,toonDeadline = true,openId = null,statusFor,afzenderKop = false,ongelezenIds = [],desktopFocus = false,...events}:Events & {items:MailAssessment[];empty:string;onSeen?:(item:MailAssessment)=>void;toonDeadline?:boolean;openId?:string|null;statusFor?:(item:MailAssessment)=>ReactNode;afzenderKop?:boolean;ongelezenIds?:string[];desktopFocus?:boolean}) {
  const lijstRef = useRef<HTMLDivElement | null>(null);
  const [open,setOpen] = useState<string|null>(openId);
  const leesPositie = useRef<{ kaart: HTMLElement; scrollTop: number } | null>(null);
  const sluitPositie = useRef<{
    kaart: HTMLElement;
    boven: number;
    scrollTop?: number;
  } | null>(null);

  useLayoutEffect(() => {
    const positie = sluitPositie.current;
    const lijst = lijstRef.current;
    if (open || !positie || !lijst) return;
    sluitPositie.current = null;
    const scroller = lijst.closest<HTMLElement>(".atelier-mobiel-lijst") ?? lijst;
    const venster = scroller.getBoundingClientRect();
    const zoom = venster.width / scroller.offsetWidth || 1;
    const onderruimte = lijst.classList.contains("atelier-lijst-ruimte")
      ? parseFloat(getComputedStyle(lijst).paddingBottom) : 0;
    const scrollbereik = scroller.scrollHeight - scroller.clientHeight - onderruimte;
    const huidigePositie = scroller.scrollTop +
      (positie.kaart.getBoundingClientRect().top - positie.boven) / zoom;

    // Meet na het inklappen, zodat de geopende mail niet meetelt als lijstlengte.
    if (scrollbereik > 8) {
      scroller.scrollTop = huidigePositie;
      return;
    }
    if (!desktopFocus) {
      const timer = window.setTimeout(() => positie.kaart.scrollIntoView({ block: "nearest" }), 80);
      return () => window.clearTimeout(timer);
    }
    scroller.scrollTop = positie.scrollTop ?? huidigePositie;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const verschil = positie.boven - positie.kaart.getBoundingClientRect().top;
    const vanaf = verschil / zoom;
    if (Math.abs(vanaf) < 1) return;

    // Beweeg de zichtbare lijst als één geheel terug. Korte lijsten hebben
    // na het sluiten te weinig scrollbereik om die beweging te scrollen.
    const animaties: Animation[] = [];
    for (const kaart of lijst.querySelectorAll<HTMLElement>(":scope > article")) {
      const kader = kaart.getBoundingClientRect();
      if (kader.bottom + Math.max(0, verschil) <= venster.top ||
          kader.top + Math.min(0, verschil) >= venster.bottom) continue;
      animaties.push(kaart.animate(
        [{ translate: `0 ${vanaf}px` }, { translate: "0 0" }],
        { duration: 230, easing: "cubic-bezier(.2,.8,.25,1)" },
      ));
    }
    return () => animaties.forEach(animatie => animatie.cancel());
  }, [open, desktopFocus]);

  // Komt de URL met een ?open=… binnen (of wisselt die), dan klapt die kaart
  // hier open. Handmatig sluiten klapt niet meteen weer open: openId blijft dan
  // gelijk, dus deze effect draait niet opnieuw.
  useEffect(() => {
    if (!openId) return;
    setOpen(openId);
  }, [openId]);

  // Volg alleen de verplaatsing van de sticky kop binnen de geopende kaart.
  // Zodra de kop aan het einde doorschuift, gaat de vorige kaart vanzelf mee.
  useLayoutEffect(() => {
    const lijst = lijstRef.current;
    if (!desktopFocus || !open || !lijst?.closest(".gskin2-inbox")) return;
    const kaart = lijst.querySelector<HTMLElement>(`[data-cid="${CSS.escape(open)}"]`);
    const vorige = kaart?.previousElementSibling;
    const kop = kaart?.querySelector<HTMLElement>(".atelier-summary");
    if (!kaart || !kop || !(vorige instanceof HTMLElement) || !vorige.matches("article")) return;

    const volgKop = () => {
      const schaal = lijst.getBoundingClientRect().width / lijst.offsetWidth || 1;
      const verschil = kop.getBoundingClientRect().top - kaart.getBoundingClientRect().top;
      vorige.style.setProperty("--volg-mailkop", Math.max(0, verschil / schaal) + "px");
    };
    volgKop();
    const observer = new ResizeObserver(volgKop);
    observer.observe(kaart);
    observer.observe(kop);
    observer.observe(lijst);
    lijst.addEventListener("scroll", volgKop, { passive: true });
    return () => {
      lijst.removeEventListener("scroll", volgKop);
      observer.disconnect();
      vorige.style.removeProperty("--volg-mailkop");
    };
  }, [desktopFocus, open, items]);

  // Breng de opengeklapte kaart in beeld zodra hij gemonteerd is.
  useEffect(() => {
    const lijst = lijstRef.current;
    if (!open || !lijst) return;
    const el = lijst.querySelector<HTMLElement>(`[data-cid="${CSS.escape(open)}"]`);
    if (!el) return;
    const timer = window.setTimeout(() => {
      if (desktopFocus) {
        const boven = el.getBoundingClientRect().top;
        const venster = lijst.getBoundingClientRect();
        // Een kaart die al tegen de plakrand staat hoeft niet nog eens
        // uitgelijnd te worden door scrollIntoView.
        if (boven >= venster.top && (
          el === lijst.querySelector("article") ||
          el.style.getPropertyValue("--focus-kop-correctie")
        )) return;
      }
      el.scrollIntoView({ block: "start", behavior: "smooth" });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [open, desktopFocus]);
  // Ruimte onder de laatste kaart (voor de zwevende knoppen) alleen als de
  // lijst al scrolt: anders zou een korte lijst onnodig scrolbaar worden.
  useEffect(() => {
    const el = lijstRef.current;
    if (!el) return;
    // Op mobiel scrolt de wikkel eromheen; op desktop de lijst zelf.
    const scroller = el.closest<HTMLElement>(".atelier-mobiel-lijst") ?? el;
    // De bovenrand van het scrollvlak op een heel pixel zetten: anders knipt de
    // browser de inhoud op een halve pixel af en lekt er 1px onder de
    // plakkende kaartkop door (alleen zichtbaar bij 100% zoom).
    const snap = () => {
      scroller.style.marginTop = "";
      const top = scroller.getBoundingClientRect().top;
      const rest = top - Math.round(top);
      if (Math.abs(rest) > 0.02) scroller.style.marginTop = `${-rest}px`;
    };
    const meet = () => {
      snap();
      // In panelen met een plakkende paginakop (Apartgezet) schuift de
      // opengeklapte kaartkop daar precies onder, met wat marge.
      const kop = scroller.querySelector<HTMLElement>(".atelier-hero-plak, .atelier-paneel-kop");
      if (kop) {
        // Staat de paginakop onder de (eveneens plakkende) bovenbalk, dan telt
        // die mee; in een schuifpaneel plakt de kop vanaf de bovenrand.
        const extra = kop.classList.contains("atelier-hero-plak")
          ? "calc(var(--bovenmarge, 0px) + var(--atelier-topbalk, 0px) + "
          : "";
        el.style.setProperty(
          "--plak-top",
          extra ? `calc(${extra}${Math.round(kop.getBoundingClientRect().height)}px + 14px)` : `${Math.round(kop.getBoundingClientRect().height) + 14}px`,
        );
      } else {
        // Op een gewone pagina met een plakkende tabselector (Verwerkt) plakt
        // de opengeklapte kaartkop daar netjes onder, niet over de tabs heen.
        const vak = el.closest<HTMLElement>(".atelier-paneel-lijst")?.parentElement;
        const tabsWrap = vak?.querySelector<HTMLElement>(".atelier-tabs")?.parentElement;
        if (tabsWrap && getComputedStyle(tabsWrap).position === "sticky") {
          const top = Number.parseFloat(getComputedStyle(tabsWrap).top) || 0;
          const hoogte = tabsWrap.getBoundingClientRect().height;
          el.style.setProperty("--plak-top", `${Math.round(top + hoogte + 14)}px`);
        }
      }
      el.classList.remove("atelier-lijst-ruimte");
      const scrolt = scroller.scrollHeight - scroller.clientHeight > 8;
      el.classList.toggle("atelier-lijst-ruimte", scrolt);
    };
    meet();
    const kijker = new ResizeObserver(meet);
    kijker.observe(scroller);
    kijker.observe(el);
    const mutatie = new MutationObserver(meet);
    mutatie.observe(scroller, { childList: true, subtree: true });
    window.addEventListener("resize", meet);
    return () => {
      kijker.disconnect();
      mutatie.disconnect();
      window.removeEventListener("resize", meet);
    };
  }, []);

  return <div className="atelier-list" ref={lijstRef}>{!items.length && <p className="atelier-leeg-melding"><span>{empty}</span></p>}<AnimatePresence initial={false}>{items.map(item => {
    const expanded = item.conversationId === open;
    const ongelezen = ongelezenIds.includes(item.conversationId);
    const concept = heeftAntwoordconcept(item);
    const statusTekst = statusFor ? statusFor(item) : atelierActietitel(item);
    // Een waarschuwing is altijd urgent: de pill wordt "Vandaag" (rood),
    // ook als de mail een eigen deadline heeft.
    const deadlineTekst = statusTekst === "Waarschuwing" ? "Vandaag" : item.deadline ? deadlineLabel(item.deadline) : "";
    const deadlineDringend = deadlineTekst === "Vandaag" || deadlineTekst === "Binnen 1 dag" || deadlineTekst.endsWith("te laat");
    return <motion.article key={item.conversationId} data-cid={item.conversationId} layout={desktopFocus ? false : "position"} initial={false}
      exit={{opacity:0,height:0,marginBottom:0,overflow:"hidden"}}
      transition={{duration:0.22,ease:"easeOut"}}><button className={`atelier-summary${afzenderKop ? " afzender-kop" : ""}`} aria-expanded={expanded}
      onClick={(event)=>{if(expanded){
        const kaart = event.currentTarget.closest("article");
        const lijst = lijstRef.current;
        if (kaart && lijst && (desktopFocus || lijst.closest(".atelier-mobiel-lijst"))) {
          const eerder = leesPositie.current;
          sluitPositie.current = {
            kaart,
            boven: event.currentTarget.getBoundingClientRect().top,
            scrollTop: eerder?.kaart === kaart ? eerder.scrollTop : undefined,
          };
          leesPositie.current = null;
          kaart.style.removeProperty("--focus-kop-correctie");
          setOpen(null);
          return;
        }
        // Alleen dichtklappen; achteraf de kaart minimaal in beeld houden zodat
        // een lange lijst niet de kaart kwijtraakt. We scrollen bewust niet
        // naar de bovenkant.
        const cid=item.conversationId;
        setOpen(null);
        window.setTimeout(()=>{
          const el=lijstRef.current?.querySelector<HTMLElement>(`[data-cid="${CSS.escape(cid)}"]`);
          el?.scrollIntoView({block:"nearest"});
        }, 80);
      } else {
        const kaart = event.currentTarget.closest("article");
        if (desktopFocus && kaart && lijstRef.current) {
          const scrollTop = lijstRef.current.scrollTop;
          leesPositie.current = { kaart, scrollTop };
          const venster = lijstRef.current.getBoundingClientRect();
          const zoom = venster.width / lijstRef.current.offsetWidth || 1;
          const plakruimte = parseFloat(getComputedStyle(lijstRef.current).getPropertyValue("--focus-lijst-bovenruimte"));
          const correctie = plakruimte - (kaart.getBoundingClientRect().top - venster.top) / zoom;
          // Behoud de getekende positie als de kaart al tegen de plakrand staat.
          kaart.style.removeProperty("--focus-kop-correctie");
          if (Math.abs(correctie) <= 1.5) {
            kaart.style.setProperty("--focus-kop-correctie", `${correctie}px`);
          }
        }
        setOpen(item.conversationId);
        onSeen?.(item);
      }}}>
      {ongelezen ? <span className="atelier-ongelezen-stip" title="Ongelezen" aria-hidden="true" /> : null}
      <span className="atelier-copy">{afzenderKop ? <><small className="atelier-kop-datum">{ontvangenLabel(item.receivedAt)}</small><strong>{item.from}</strong></> : <><small>{item.from}</small><span className="atelier-actie"><strong>{statusTekst}</strong>{concept ? <small className="atelier-badge">Concept</small> : null}</span></>}<span className="atelier-onderwerp">{item.shortSubject || item.subject}</span></span><span className="atelier-status">
      {afzenderKop ? <><small className="atelier-kop-status">{statusTekst}</small>{concept ? <small className="atelier-badge">Concept</small> : null}</> : null}
      {toonDeadline && deadlineTekst && <small className={"atelier-deadline-pill" + (deadlineDringend ? " atelier-late" : "")}>{deadlineTekst}</small>}</span><span aria-hidden="true" className="atelier-chevron"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6.5 8 10.5 12 6.5" /></svg></span>
    </button>{expanded && <Panel item={item} {...events}/>}</motion.article>;
  })}</AnimatePresence></div>;
}
