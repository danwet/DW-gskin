"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { isValidCalendarDate } from "@/lib/scan/validate";
import { neemScanBestand, opScanBestand } from "@/lib/scan-start";
import { PageTitle } from "./PageTitle";
import { useInbox } from "./AgentInbox";
import { useApp } from "./AppProvider";
import { InvoicePreview } from "./InvoicePreview";
import { PAGINA_VAK } from "@/lib/page-layout";
import { SCAN_NIEUW } from "@/lib/scan-nieuw";
import { schoonFoto } from "@/lib/scan/foto-schonen";
import type { BonnetjeGegevens } from "@/lib/scan/bonnetje";

type UploadResult = {
  scanId: string;
  storedName: string;
  fileName: string;
  mime: string;
  previewUrl: string;
  soort?: "factuur" | "bonnetje";
  extracted?: {
    lines?: { description: string; amount?: number }[];
    vat?: number;
    supplier: string;
    invoiceNumber: string;
    invoiceDate: string;
    dueDate: string;
    dueDateSource: string;
    amount: number | null;
    currency: string;
    iban: string;
    reference: string;
    senderSays: string;
    soort?: string;
    overtreding?: string;
    korteOvertreding?: string;
    kenteken?: string;
  };
  bonnetje?: BonnetjeGegevens;
  textReadable: boolean;
  warning: string | null;
};

type BonnetjeForm = {
  bedrijfsnaam: string;
  adres: string;
  woonplaats: string;
  telefoon: string;
  datum: string;
  bonnummer: string;
  pasnummer: string;
  betaalmethode: string;
  totaal: string;
  valuta: string;
  lines: { description: string; amount: string }[];
};

type FormState = {
  supplier: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  dueDateSource: string;
  amount: string;
  currency: string;
  iban: string;
  reference: string;
  senderSays: string;
  overtreding: string;
  korteOvertreding: string;
  kenteken: string;
};

type ExistingInvoice = {
  conversationId: string;
  from: string;
  subject: string;
  invoice?: { supplier?: string; invoiceNumber?: string; amount?: number; currency?: string; dueDate?: string };
};

// Zelfde veldstijl als in Instellingen en het opstelvenster: geen kader, maar
// een lijn onder het veld.
// Vaste hoogte, net als in Instellingen: anders is een keuzelijst lager dan een
// tekstveld en springt de rij in hoogte.
const inputClass = "veld-underline mt-1 h-9 px-0 py-0 text-[14px] text-ink";
const labelClass = "text-[11px] font-medium tracking-[0.08em] text-[var(--faint)]";

/** ISO (YYYY-MM-DD) naar wat je ziet: dd / mm / jjjj. */
function isoNaarBeeld(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return match ? `${match[3]} / ${match[2]} / ${match[1]}` : "";
}

/** Wat je typt terug naar ISO; ook "6-12-2026" en "06122026" werken. */
function beeldNaarIso(text: string): string | null {
  const delen = /^(\d{1,2})\s*[-/.\s]\s*(\d{1,2})\s*[-/.\s]\s*(\d{2,4})$/.exec(text.trim());
  let dag: number; let maand: number; let jaar: number;
  if (delen) {
    dag = Number(delen[1]); maand = Number(delen[2]); jaar = Number(delen[3]);
  } else {
    const cijfers = text.replace(/\D/g, "");
    if (cijfers.length !== 8) return null;
    dag = Number(cijfers.slice(0, 2)); maand = Number(cijfers.slice(2, 4)); jaar = Number(cijfers.slice(4));
  }
  if (jaar < 100) jaar += 2000;
  if (jaar < 1900 || jaar > 2200 || maand < 1 || maand > 12 || dag < 1 || dag > 31) return null;
  const proef = new Date(jaar, maand - 1, dag, 12);
  if (proef.getFullYear() !== jaar || proef.getMonth() !== maand - 1 || proef.getDate() !== dag) return null;
  const twee = (waarde: number, lengte = 2) => String(waarde).padStart(lengte, "0");
  return `${twee(jaar, 4)}-${twee(maand)}-${twee(dag)}`;
}

/** Schuift een ISO-datum een aantal dagen op of terug. */
function schuifIso(iso: string, dagen: number): string {
  const [jaar, maand, dag] = iso.split("-").map(Number);
  return new Date(jaar, maand - 1, dag + dagen, 12).toLocaleDateString("sv-SE");
}

function vandaagIso(): string {
  return new Date().toLocaleDateString("sv-SE");
}

export function ScanView({ embedded = false, onClose }: { embedded?: boolean; onClose?: () => void } = {}) {
  const router = useRouter();
  const inbox = useInbox();
  const { settings } = useApp();
  const atelier = settings.skin !== "cards";
  const [soort, zetSoort] = useState<"factuur" | "bonnetje">("factuur");
  const [bonForm, zetBonForm] = useState<BonnetjeForm | null>(null);
  const [bonDatumTekst, zetBonDatumTekst] = useState(() => isoNaarBeeld(vandaagIso()));
  const [stage, setStage] = useState<"idle" | "uploading" | "review" | "saving" | "saved" | "error">("idle");
  const [dragging, setDragging] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [data, setData] = useState<UploadResult | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  // Factuurdatum staat standaard op vandaag (de dag van uploaden) en is met de
  // pijltjestoetsen te verschuiven, net als in de agenda.
  const [datumTekst, setDatumTekst] = useState(() => isoNaarBeeld(vandaagIso()));
  // Een ingescande factuur is per definitie nog niet betaald: die gaat de
  // workflow in. Geen statuskeuze meer in het formulier.
  const [paid] = useState(false);
  const [mobileTab, setMobileTab] = useState<"scan" | "gegevens">("scan");
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<ExistingInvoice | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  // De preview in de review toont de originele foto/het originele pdf, niet de
  // opgeschoonde versie die alleen voor het model bedoeld is.
  const [origineelUrl, setOrigineelUrl] = useState<string | null>(null);
  const origineelUrlRef = useRef<string | null>(null);
  const uploadVolgnummer = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const photoRef = useRef<HTMLInputElement | null>(null);
  /** Fotobibliotheek (geen camera): de "Upload foto"-knop op mobiel/iPad. */
  const galerijRef = useRef<HTMLInputElement | null>(null);
  // Op een telefoon biedt de bestandskiezer bij afbeeldingen ook "Take photo"
  // aan; dat is dubbelop naast de knop "Foto maken". Daar dus alleen pdf's.
  const [alleenPdf, setAlleenPdf] = useState(false);
  useEffect(() => {
    const smal = window.matchMedia("(max-width: 767px)");
    const bijwerken = () => setAlleenPdf(smal.matches);
    bijwerken();
    smal.addEventListener("change", bijwerken);
    return () => smal.removeEventListener("change", bijwerken);
  }, []);

  // `reset` staat verderop; via een ref kunnen we hem ook hier al gebruiken.
  const resetRef = useRef<() => void>(() => undefined);

  const dueValid = useMemo(() => Boolean(form?.dueDate && isValidCalendarDate(form.dueDate)), [form?.dueDate]);
  const bonBedrag = Number((bonForm?.totaal ?? "").replace(",", "."));
  const bonValid = Boolean(bonForm?.datum && isValidCalendarDate(bonForm.datum) && Number.isFinite(bonBedrag) && bonBedrag > 0);

  const upload = useCallback(async (uploaded: File, gekozenSoort: "factuur" | "bonnetje" = soort) => {
    // Onthoud het origineel voor de preview; de upload gebruikt de opgeschoonde
    // versie voor het model.
    const vorigeUrl = origineelUrlRef.current;
    const nieuweUrl = URL.createObjectURL(uploaded);
    origineelUrlRef.current = nieuweUrl;
    setOrigineelUrl(nieuweUrl);
    if (vorigeUrl) URL.revokeObjectURL(vorigeUrl);
    setStage("uploading");
    setError(null);
    setDuplicate(null);
    setSavedMessage(null);
    setDatumTekst(isoNaarBeeld(vandaagIso()));
    // Een foto van een scherm heeft moiré-strepen; die halen we er eerst uit
    // zodat het model de letters goed ziet. Lukt opschonen niet, dan gaat de
    // originele foto gewoon mee.
    const nummer = ++uploadVolgnummer.current;
    const teSturen = await schoonFoto(uploaded).catch(() => uploaded);
    const body = new FormData();
    body.append("file", teSturen);
    body.append("soort", gekozenSoort);
    body.append("origineleNaam", uploaded.name);
    try {
      const response = await fetch("/api/scan/upload", { method: "POST", body });
      const payload = (await response.json().catch(() => null)) as (UploadResult & { error?: string }) | null;
      if (!response.ok || !payload) throw new Error(payload?.error ?? "Uploaden is mislukt.");
      if (uploadVolgnummer.current !== nummer) return;
      setData(payload);
      if (gekozenSoort === "bonnetje") {
        const ext = payload.bonnetje;
        const datum = ext?.datum || vandaagIso();
        zetBonForm({
          bedrijfsnaam: ext?.bedrijfsnaam ?? "",
          adres: ext?.adres ?? "",
          woonplaats: ext?.woonplaats ?? "",
          telefoon: ext?.telefoon ?? "",
          datum,
          bonnummer: ext?.bonnummer ?? "",
          pasnummer: ext?.pasnummer ?? "",
          betaalmethode: ext?.betaalmethode ?? "",
          totaal: ext?.totaal != null ? String(ext.totaal) : "",
          valuta: ext?.valuta || "EUR",
          lines: (ext?.lines ?? []).map(regel => ({
            description: regel.description,
            amount: regel.amount != null ? String(regel.amount) : "",
          })),
        });
        zetBonDatumTekst(isoNaarBeeld(datum));
        setForm(null);
        setStage("review");
        return;
      }
      const ext = payload.extracted;
      if (!ext) throw new Error("Geen factuurgegevens ontvangen.");
      setForm({
        supplier: ext.supplier,
        invoiceNumber: ext.invoiceNumber,
        // Vandaag alleen als de factuur zelf geen enkele datum noemt. Staat er
        // wel een uiterste betaaldatum op, dan verzinnen we geen factuurdatum.
        invoiceDate: ext.invoiceDate || (ext.dueDate ? "" : vandaagIso()),
        dueDate: ext.dueDate,
        dueDateSource: ext.dueDateSource,
        amount: ext.amount != null ? String(ext.amount) : "",
        currency: ext.currency || "EUR",
        iban: ext.iban,
        // Het declaratie-/factuurnummer is het betalingskenmerk; staat er een
        // eigen kenmerk in de factuur, dan gaat dat voor.
        // Het factuurnummer zit in het betalingskenmerk; daar herkent de
        // leverancier de betaling aan.
        reference: ext.reference || (ext.invoiceNumber ? `Factuur: ${ext.invoiceNumber}` : ""),
        senderSays: ext.senderSays,
        overtreding: ext.overtreding ?? "",
        korteOvertreding: ext.korteOvertreding ?? "",
        kenteken: ext.kenteken ?? "",
      });
      zetBonForm(null);
      setDatumTekst(isoNaarBeeld(ext.invoiceDate || (ext.dueDate ? "" : vandaagIso())));
      setStage("review");
    } catch (err) {
      if (uploadVolgnummer.current !== nummer) return;
      // Technische meldingen (zoals "The string did not match the expected
      // pattern") zeggen de gebruiker niets; die gaan naar de console.
      console.warn("Scan uploaden mislukt:", err);
      setError(gekozenSoort === "bonnetje"
        ? "De bon kon niet worden gelezen. Probeer het opnieuw of kies een ander bestand."
        : "De factuur kon niet worden gelezen. Probeer het opnieuw of kies een ander bestand.");
      setStage("error");
    }
  }, [soort]);

  const onFiles = useCallback(
    (list: FileList | null) => {
      const picked = list?.[0];
      if (!picked) return;
      setFile(picked);
      void upload(picked);
    },
    [upload],
  );

  /** Een foto die net met de camera is gemaakt, meteen verwerken. */
  const startMetBestand = useCallback(
    (bestand: File) => {
      setFile(bestand);
      void upload(bestand);
    },
    [upload],
  );

  // De menubalk opent de camera en geeft de foto hier af: bij openen halen we
  // hem op, staat het scherm al open dan komt hij via de luisteraar binnen.
  useEffect(() => {
    const binnen = neemScanBestand();
    if (binnen) startMetBestand(binnen);
    return opScanBestand(startMetBestand);
  }, [startMetBestand]);

  const save = useCallback(
    async (opts?: { attachTo?: string; confirmDuplicate?: boolean }) => {
      if (!data || !form) return;
      if (!isValidCalendarDate(form.dueDate)) {
        setError("Een geldige uiterste betaaldatum is verplicht.");
        return;
      }
      setStage("saving");
      setError(null);
      setDuplicate(null);
      const amount = form.amount.trim() === "" ? null : Number(form.amount.replace(",", "."));
      try {
        const response = await fetch("/api/scan/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            scanId: data.scanId,
            lines: data.extracted?.lines,
            vat: data.extracted?.vat,
            storedName: data.storedName,
            fileName: data.fileName,
            mime: data.mime,
            supplier: form.supplier,
            invoiceNumber: form.invoiceNumber,
            invoiceDate: form.invoiceDate,
            dueDate: form.dueDate,
            amount: amount && Number.isFinite(amount) ? amount : null,
            currency: form.currency,
            iban: form.iban,
            reference: form.reference,
            overtreding: form.overtreding,
            korteOvertreding: form.korteOvertreding,
            kenteken: form.kenteken,
            senderSays: form.senderSays,
            paid,
            ...(opts?.attachTo ? { attachToConversationId: opts.attachTo } : {}),
            ...(opts?.confirmDuplicate ? { confirmDuplicate: true } : {}),
          }),
        });
        const payload = (await response.json().catch(() => null)) as {
          ok?: boolean;
          duplicate?: boolean;
          existing?: ExistingInvoice;
          item?: { conversationId: string };
          error?: string;
        } | null;
        if (response.status === 409 && payload?.duplicate && payload.existing) {
          setDuplicate(payload.existing);
          setStage("review");
          return;
        }
        if (!response.ok || !payload?.ok) {
          throw new Error(payload?.error ?? "Opslaan is mislukt.");
        }
        // Direct terug naar Focus: daar staat de nieuwe kaart. Wie nog een
        // factuur wil scannen tikt gewoon weer op Scannen.
        setSavedMessage(opts?.attachTo ? "Scan toegevoegd aan de bestaande factuur." : "Factuur opgeslagen.");
        await inbox.reload().catch(() => undefined);
        resetRef.current();
        if (embedded) onClose?.(); else router.push("/");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Opslaan is mislukt.");
        setStage("review");
      }
    },
    [data, form, paid],
  );

  const saveBonnetje = useCallback(async () => {
    if (!data || !bonForm) return;
    if (!isValidCalendarDate(bonForm.datum)) {
      setError("Vul een geldige datum in.");
      return;
    }
    const totaal = Number(bonForm.totaal.replace(",", "."));
    if (!Number.isFinite(totaal) || totaal <= 0) {
      setError("Vul een geldig totaalbedrag in.");
      return;
    }
    setStage("saving");
    setError(null);
    const lines = bonForm.lines.flatMap(regel => {
      const omschrijving = regel.description.trim();
      if (!omschrijving) return [];
      const ruw = regel.amount.trim();
      const bedrag = ruw === "" ? undefined : Number(ruw.replace(",", "."));
      return [{ description: omschrijving, ...(Number.isFinite(bedrag) ? { amount: bedrag } : {}) }];
    });
    try {
      const response = await fetch("/api/scan/bonnetje/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scanId: data.scanId,
          storedName: data.storedName,
          fileName: data.fileName,
          mime: data.mime,
          bedrijfsnaam: bonForm.bedrijfsnaam,
          adres: bonForm.adres,
          woonplaats: bonForm.woonplaats,
          telefoon: bonForm.telefoon,
          datum: bonForm.datum,
          bonnummer: bonForm.bonnummer,
          pasnummer: bonForm.pasnummer,
          betaalmethode: bonForm.betaalmethode,
          lines,
          totaal,
          valuta: bonForm.valuta,
          btw: data.bonnetje?.btw ?? null,
        }),
      });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !payload?.ok) throw new Error(payload?.error ?? "Opslaan is mislukt.");
      setSavedMessage("Bonnetje opgeslagen.");
      await inbox.reload().catch(() => undefined);
      resetRef.current();
      if (embedded) onClose?.(); else router.push("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Opslaan is mislukt.");
      setStage("review");
    }
  }, [data, bonForm, inbox, embedded, onClose, router]);

  const reset = useCallback(() => {
    uploadVolgnummer.current += 1;
    setStage("idle");
    setData(null);
    setForm(null);
    zetBonForm(null);
    zetBonDatumTekst(isoNaarBeeld(vandaagIso()));
    setFile(null);
    setError(null);
    setDuplicate(null);
    setSavedMessage(null);
    if (origineelUrlRef.current) {
      URL.revokeObjectURL(origineelUrlRef.current);
      origineelUrlRef.current = null;
    }
    setOrigineelUrl(null);
    if (inputRef.current) inputRef.current.value = "";
    if (galerijRef.current) galerijRef.current.value = "";
  }, []);

  // Bij het verlaten van de pagina de laatste preview-URL opruimen.
  useEffect(() => () => {
    if (origineelUrlRef.current) URL.revokeObjectURL(origineelUrlRef.current);
  }, []);
  resetRef.current = reset;

  // Tik je op "Scannen", dan begin je een nieuwe factuur: een vorige, nog niet
  // opgeslagen scan gaat weg in plaats van terug te komen als je de camera
  // wegklikt.
  useEffect(() => {
    const bijNieuweScan = () => reset();
    window.addEventListener(SCAN_NIEUW, bijNieuweScan);
    return () => window.removeEventListener(SCAN_NIEUW, bijNieuweScan);
  }, [reset]);

  const field = (key: keyof FormState, value: string) => setForm((current) => (current ? { ...current, [key]: value } : current));
  const bonField = (key: keyof Omit<BonnetjeForm, "lines">, value: string) => zetBonForm((current) => (current ? { ...current, [key]: value } : current));
  const bonRegel = (index: number, veld: "description" | "amount", value: string) =>
    zetBonForm((current) => current ? { ...current, lines: current.lines.map((regel, i) => i === index ? { ...regel, [veld]: value } : regel) } : current);

  const kiesSoort = useCallback((nieuw: "factuur" | "bonnetje") => {
    if (nieuw === soort || (stage !== "idle" && stage !== "error")) return;
    resetRef.current();
    zetSoort(nieuw);
  }, [soort, stage]);
  const veegStart = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (event: React.TouchEvent) => {
    const doel = event.target as HTMLElement;
    if (doel.closest("input,textarea,select")) { veegStart.current = null; return; }
    const touch = event.touches[0];
    if (touch) veegStart.current = { x: touch.clientX, y: touch.clientY };
  };
  const onTouchEnd = (event: React.TouchEvent) => {
    const start = veegStart.current;
    veegStart.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 48 || Math.abs(dx) <= Math.abs(dy)) return;
    if (stage === "review" || stage === "saving") {
      if (dx < 0 && mobileTab === "scan") setMobileTab("gegevens");
      else if (dx > 0 && mobileTab === "gegevens") setMobileTab("scan");
      return;
    }
    if (dx < 0 && soort === "factuur") kiesSoort("bonnetje");
    else if (dx > 0 && soort === "bonnetje") kiesSoort("factuur");
  };

  return (
    // Op mobiel precies zo hoog als het scrollvlak zelf: geen eigen marge
    // erbij, want die zou de pagina alsnog laten scrollen.
    // `100% - 0.5rem`: het vlak begint met een spatie van 8 px, en die telt mee
    // in de hoogte. Zonder die correctie scrolt de pagina precies 8 px.
    <div
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      // Het lege scherm vult precies het scrollvlak; zodra er een scan is, mag
      // de pagina gewoon scrollen tot onder de foto en de gegevens.
      className={embedded
        ? "scan-embedded flex min-h-0 flex-col"
        : `${PAGINA_VAK} flex min-h-0 flex-col max-md:pb-0 ${atelier ? "atelier-scan-pagina" : ""} ${stage === "review" || stage === "saving" ? "" : "max-md:h-[calc(100%-0.5rem)] max-md:overflow-hidden"}`}
    >
      {(stage === "idle" || stage === "error") && (
        <div role="tablist" aria-label="Factuur of bonnetje"
          className="relative mx-auto mb-3 flex w-full max-w-[320px] shrink-0 rounded-full bg-[var(--pil-rust)] p-1">
          {(["factuur", "bonnetje"] as const).map((tab) => {
            const actief = soort === tab;
            return <button key={tab} type="button" role="tab" aria-selected={actief}
              onClick={() => kiesSoort(tab)}
              className="relative flex-1 rounded-full px-4 py-1.5 text-[13px] font-medium">
              {actief ? <motion.span layoutId="scan-soort-pil" aria-hidden
                className="absolute inset-0 rounded-full bg-[var(--pil-actief)]"
                transition={{ type: "spring", stiffness: 380, damping: 34, mass: 0.6 }} /> : null}
              <span className={`relative ${actief ? "text-[var(--pil-actief-ink)]" : "text-[var(--muted)]"}`}>
                {tab === "factuur" ? "Factuur" : "Bonnetje"}
              </span>
            </button>;
          })}
        </div>
      )}
      {!atelier && !embedded && <PageTitle eyebrow="Document" title="Document verwerken" plakkend eiland={false} />}

      {stage === "idle" || stage === "error" ? (
        <section
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            onFiles(event.dataTransfer.files);
          }}
          // Op mobiel staat het vak in het midden van de pagina; op desktop
          // blijft de vaste bovenmarge van 200 px.
          className={
            atelier
              ? (embedded ? "atelier-scan scan-upload" : "atelier-scan")
              : `glass-panel mx-auto w-[86%] rounded-[24px] px-6 py-14 text-center max-md:my-auto md:mt-[200px] md:w-3/4 ${dragging ? "ring-2 ring-[var(--blue)]" : ""}`
          }
        >
          {atelier ? (
            <div className={dragging ? "atelier-drop over" : "atelier-drop"}>
              <svg aria-hidden="true" viewBox="0 0 24 24" className="hidden min-[1025px]:block">
                <path d="M5 8V3h14v5 M3 11h18v9H3z M7 16h10" />
              </svg>
              <h2>
                <span className="hidden min-[1025px]:inline">{soort === "bonnetje" ? "Sleep je bonnetje hierheen" : "Sleep je factuur hierheen"}</span>
                <span className="md:hidden">{soort === "bonnetje" ? "Upload je bonnetje" : "Upload je factuur"}</span>
              </h2>
              <p>
                <span className="hidden min-[1025px]:inline">PDF, JPG of PNG · één bestand · maximaal 15 MB</span>
                <span className="md:hidden">{soort === "bonnetje" ? "Foto · maximaal 15 MB" : "PDF of een foto · maximaal 15 MB"}</span>
              </p>
              <div className="atelier-actions atelier-kies-rij">
                {/* Desktop: één knop die pdf én foto accepteert. */}
                <button type="button" onClick={() => inputRef.current?.click()} className={"primary" + (soort === "bonnetje" ? " atelier-kies-bonnetje" : "")}>
                  {soort === "bonnetje" ? "Upload bonnetje" : "Upload factuur"}
                </button>
                <button
                  type="button"
                  onClick={() => galerijRef.current?.click()}
                  className="atelier-kies-foto"
                >
                  Upload foto
                </button>
              </div>
              {error ? <p className="mt-4 text-[13px] text-[var(--danger)]">{error}</p> : null}
            </div>
          ) : (
            <>
          {/* Op een telefoon kun je niets slepen, daar staat wat je wél kunt. */}
          <p className="text-[17px] font-semibold text-[var(--ink)]">
            <span className="max-md:hidden">{soort === "bonnetje" ? "Sleep je bonnetje of bonfoto hierheen" : "Sleep je ingescande factuur of factuurfoto hierheen"}</span>
            <span className="md:hidden">{soort === "bonnetje" ? "Maak een foto van je bonnetje, of upload de .pdf." : "Maak een foto van je factuur, of upload de .pdf."}</span>
          </p>
          <p className="mt-1 text-[13px] text-[var(--muted)] max-md:text-[12px]">
            PDF, JPG of PNG · één document tegelijk · maximaal 15 MB
          </p>
          {/* Op mobiel eerst de camera: dat is daar de gewone route. */}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3 max-md:flex-col-reverse max-md:flex-nowrap">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="btn-primary focus-ring rounded-full px-5 py-2.5 text-[14px]"
            >
              Kies bestand
            </button>
            <button
              type="button"
              onClick={() => photoRef.current?.click()}
              className="glass-chip focus-ring rounded-full px-5 py-2.5 text-[14px] font-medium md:hidden"
            >
              Foto maken
            </button>
          </div>
            </>
          )}
          <input
            ref={inputRef}
            type="file"
            accept={alleenPdf ? ".pdf,application/pdf" : ".pdf,application/pdf,image/jpeg,image/png"}
            className="hidden"
            onChange={(event) => {
              onFiles(event.target.files);
              event.currentTarget.value = "";
            }}
          />
          <input
            ref={photoRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(event) => {
              onFiles(event.target.files);
              event.currentTarget.value = "";
            }}
          />
          <input
            ref={galerijRef}
            type="file"
            accept="image/jpeg,image/png"
            className="hidden"
            onChange={(event) => {
              onFiles(event.target.files);
              event.currentTarget.value = "";
            }}
          />
          {error ? <p className="mt-4 text-[13px] text-[var(--danger)]">{error}</p> : null}
        </section>
      ) : null}

      {stage === "uploading" ? (
        atelier ? (
          // Zelfde kaart en positie als het uploadvak op het scherm ervoor.
          <section className="atelier-scan">
            <div className="atelier-laden">
              <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-[var(--atelier-line)] border-t-[var(--atelier-accent)]" />
              <h2>{soort === "bonnetje" ? "Bonnetje wordt uitgelezen…" : "Factuur wordt uitgelezen…"}</h2>
              <p>Dit kan even duren.</p>
            </div>
          </section>
        ) : (
          // Dezelfde bovenmarge als het sleepvak: het vlak blijft staan waar het
          // staat terwijl de factuur wordt uitgelezen.
          <section className="glass-panel mx-auto w-[86%] rounded-[24px] px-6 py-14 text-center max-md:my-auto md:mt-[200px] md:w-3/4">
            <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-[var(--line)] border-t-[var(--blue)]" />
            <p className="mt-4 text-[15px] font-medium text-[var(--ink)]">{soort === "bonnetje" ? "Bonnetje wordt uitgelezen…" : "Factuur wordt uitgelezen…"}</p>
            <p className="mt-1 text-[13px] text-[var(--muted)]">Dit kan even duren.</p>
          </section>
        )
      ) : null}

      {stage === "review" || stage === "saving" ? (
        data && (soort === "bonnetje" ? bonForm : form) ? (
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Tabkeuze tussen de scan en de gegevens: één rustige balk met een
                pil die meeschuift, geen actieknoppen. */}
            <div
              role="tablist"
              aria-label="Scan of gegevens"
              className="relative flex rounded-full bg-[var(--pil-rust)] p-1 lg:hidden"
            >
              {([
                { id: "scan", label: "Bron" },
                { id: "gegevens", label: "Gegevens" },
              ] as const).map((tab) => {
                const actief = mobileTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={actief}
                    onClick={() => setMobileTab(tab.id)}
                    className="relative flex-1 rounded-full px-4 py-1.5 text-[13px] font-medium"
                  >
                    {actief ? (
                      <motion.span
                        layoutId="scan-tab-pil"
                        aria-hidden
                        className="absolute inset-0 rounded-full bg-[var(--pil-actief)]"
                        transition={{ type: "spring", stiffness: 380, damping: 34, mass: 0.6 }}
                      />
                    ) : null}
                    <span
                      className={`relative ${
                        actief ? "text-[var(--pil-actief-ink)]" : "text-[var(--muted)]"
                      }`}
                    >
                      {tab.label}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Scan preview */}
            <section className={`glass-panel overflow-hidden rounded-[24px] p-4 ${mobileTab === "scan" ? "block" : "hidden lg:block"}`}>
              <p className={labelClass}>ORIGINELE SCAN</p>
              {data.mime === "application/pdf" ? (
                // Een pdf toont in een iframe niet in elke browser; render de
                // eerste pagina daarom als afbeelding, zoals bij facturen.
                <div className="mt-2">
                  <InvoicePreview url={origineelUrl ?? data.previewUrl} title="Scan" />
                </div>
              ) : (
                <div className="mt-2 h-[420px] overflow-hidden rounded-2xl bg-[var(--bg)] max-md:h-auto sm:h-[560px]">
                  <img
                    src={origineelUrl ?? data.previewUrl}
                    alt="Scan"
                    className="h-full w-full object-contain max-md:h-auto max-md:object-fill"
                  />
                </div>
              )}
              <div className="mt-3 flex items-center justify-between gap-3">
                <p className="truncate text-[12px] text-[var(--muted)]">{data.fileName}</p>
                <div className="flex shrink-0 items-center gap-3">
                  <a
                    href={origineelUrl ?? `${data.previewUrl}?download=1`}
                    download={data.fileName}
                    className="text-[13px] font-medium text-[var(--blue)]"
                  >
                    Download
                  </a>
                  <a
                    href={origineelUrl ?? data.previewUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[13px] font-medium text-[var(--blue)]"
                  >
                    Open volledig
                  </a>
                </div>
              </div>
            </section>

            {/* Form */}
            <section className={`space-y-4 ${mobileTab === "gegevens" ? "block" : "hidden lg:block"}`}>
              {data.warning ? (
                <div className="glass-panel rounded-2xl px-4 py-3">
                  <p className="text-[13px] leading-5 text-[var(--orange)]">{data.warning}</p>
                  <button
                    type="button"
                    onClick={() => file && void upload(file)}
                    className="focus-ring mt-2 text-[12px] font-medium text-[var(--blue)]"
                  >
                    Opnieuw proberen
                  </button>
                </div>
              ) : null}

              {duplicate ? (
                <div className="glass-panel rounded-2xl px-4 py-3">
                  <p className="text-[13px] font-medium text-[var(--ink)]">Deze factuur bestaat waarschijnlijk al:</p>
                  <p className="mt-1 text-[13px] text-[var(--muted)]">
                    {duplicate.from} · {duplicate.invoice?.invoiceNumber || duplicate.subject}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void save({ attachTo: duplicate.conversationId })}
                      className="btn-primary focus-ring rounded-full px-4 py-2 text-[13px]"
                    >
                      Scan toevoegen aan bestaande factuur
                    </button>
                    <button
                      type="button"
                      onClick={() => void save({ confirmDuplicate: true })}
                      className="glass-chip focus-ring rounded-full px-4 py-2 text-[13px] font-medium text-[var(--ink)]"
                    >
                      Toch als nieuwe opslaan
                    </button>
                    <button
                      type="button"
                      onClick={() => setDuplicate(null)}
                      className="focus-ring rounded-full px-3 py-2 text-[13px] text-[var(--muted)]"
                    >
                      Annuleren
                    </button>
                  </div>
                </div>
              ) : null}

              {soort === "factuur" && form ? <>
              <div className="glass-panel rounded-[24px] p-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className={labelClass} htmlFor="scan-supplier">Leverancier</label>
                    <input id="scan-supplier" className={inputClass} value={form.supplier} onChange={(e) => field("supplier", e.target.value)} placeholder="Naam leverancier" />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="scan-amount">Totaalbedrag</label>
                    {/* Het euroteken staat in het veld, zoals het ook op de
                        factuur staat; de lijn loopt door onder allebei. */}
                    <div className="veld-underline mt-1 flex h-9 items-center gap-1 text-[14px] text-ink">
                      <span aria-hidden="true">€</span>
                      <input
                        id="scan-amount"
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min="0"
                        className="w-full min-w-0 bg-transparent px-0 py-0 text-[14px] text-ink outline-none"
                        value={form.amount}
                        onChange={(e) => field("amount", e.target.value)}
                        placeholder="0,00"
                      />
                    </div>
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="scan-invoiceDate">Factuurdatum</label>
                    <input
                      id="scan-invoiceDate"
                      type="text"
                      inputMode="numeric"
                      placeholder="dd / mm / jjjj"
                      className={inputClass}
                      value={datumTekst}
                      onKeyDown={(event) => {
                        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                        // Pijltje omhoog is een dag terug, omlaag een dag verder —
                        // net als in de agenda.
                        event.preventDefault();
                        const iso = beeldNaarIso(datumTekst) ?? form.invoiceDate ?? vandaagIso();
                        const volgende = schuifIso(iso, event.key === "ArrowUp" ? -1 : 1);
                        field("invoiceDate", volgende);
                        setDatumTekst(isoNaarBeeld(volgende));
                      }}
                      onChange={(event) => {
                        setDatumTekst(event.target.value);
                        const iso = beeldNaarIso(event.target.value);
                        if (iso) field("invoiceDate", iso);
                      }}
                      onBlur={() => {
                        const iso = beeldNaarIso(datumTekst);
                        if (!iso) {
                          // Ongeldige invoer: terug naar de geldige datum.
                          setDatumTekst(isoNaarBeeld(form.invoiceDate || vandaagIso()));
                          return;
                        }
                        field("invoiceDate", iso);
                        setDatumTekst(isoNaarBeeld(iso));
                      }}
                    />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="scan-due">Uiterste betaaldatum *</label>
                    <input id="scan-due" type="date" className={inputClass} value={form.dueDate} onChange={(e) => field("dueDate", e.target.value)} required />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="scan-iban">IBAN</label>
                    <input id="scan-iban" className={inputClass} value={form.iban} onChange={(e) => field("iban", e.target.value)} placeholder="NL00 BANK 0000 0000 00" />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="scan-reference">Betalingskenmerk</label>
                    <input
                      id="scan-reference"
                      className={inputClass}
                      value={form.reference}
                      onChange={(e) => field("reference", e.target.value)}
                      placeholder="Factuur: 18312"
                    />
                  </div>
                  {/* Een bekeuring is geen factuur: bij CJIB-brieven horen de
                      overtreding en het kenteken erbij. */}
                  {data?.extracted?.soort === "boete" ? (
                    <>
                      <div>
                        <label className={labelClass} htmlFor="scan-overtreding">Overtreding</label>
                        <input
                          id="scan-overtreding"
                          className={inputClass}
                          value={form.overtreding}
                          onChange={(e) => field("overtreding", e.target.value)}
                          placeholder="Bijv. telefoon in de hand tijdens het rijden"
                        />
                      </div>
                      <div>
                        <label className={labelClass} htmlFor="scan-kenteken">Kenteken</label>
                        <input
                          id="scan-kenteken"
                          className={inputClass}
                          value={form.kenteken}
                          onChange={(e) => field("kenteken", e.target.value)}
                          placeholder="12-ABC-3"
                        />
                      </div>
                    </>
                  ) : null}
                  <div className="sm:col-span-2">
                    <label className={labelClass} htmlFor="scan-consequence">Aangekondigd gevolg bij uitstel</label>
                    <input id="scan-consequence" className={inputClass} value={form.senderSays} onChange={(e) => field("senderSays", e.target.value)} placeholder="Bijv. incasso, opschorting…" />
                  </div>
                </div>

              </div>

              {!dueValid ? (
                <p className="mb-3 text-center text-[12px] font-medium text-[var(--danger)]">
                  Vul een geldige uiterste betaaldatum in om op te slaan.
                </p>
              ) : null}
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void save()}
                  disabled={!dueValid || stage === "saving"}
                  className="btn-primary focus-ring rounded-full px-5 py-2.5 text-[14px] disabled:opacity-50"
                >
                  {stage === "saving" ? "Opslaan…" : "Factuur opslaan"}
                </button>
                <button type="button" onClick={reset} className="focus-ring rounded-full px-4 py-2.5 text-[13px] text-[var(--muted)]">
                  Annuleren
                </button>
                {error ? <p className="text-[13px] text-[var(--danger)]">{error}</p> : null}
              </div>
              </> : null}


              {soort === "bonnetje" && bonForm ? <>
                <div className="glass-panel rounded-[24px] p-5">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className={labelClass} htmlFor="bon-bedrijf">Bedrijfsnaam</label>
                      <input id="bon-bedrijf" className={inputClass} value={bonForm.bedrijfsnaam} onChange={(e) => bonField("bedrijfsnaam", e.target.value)} placeholder="Naam winkel of leverancier" />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="bon-datum">Datum *</label>
                      <input
                        id="bon-datum"
                        type="text"
                        inputMode="numeric"
                        placeholder="dd / mm / jjjj"
                        className={inputClass}
                        value={bonDatumTekst}
                        onKeyDown={(event) => {
                          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                          event.preventDefault();
                          const iso = beeldNaarIso(bonDatumTekst) ?? bonForm.datum ?? vandaagIso();
                          const volgende = schuifIso(iso, event.key === "ArrowUp" ? -1 : 1);
                          bonField("datum", volgende);
                          zetBonDatumTekst(isoNaarBeeld(volgende));
                        }}
                        onChange={(event) => {
                          zetBonDatumTekst(event.target.value);
                          const iso = beeldNaarIso(event.target.value);
                          if (iso) bonField("datum", iso);
                        }}
                        onBlur={() => {
                          const iso = beeldNaarIso(bonDatumTekst);
                          if (!iso) {
                            zetBonDatumTekst(isoNaarBeeld(bonForm.datum || vandaagIso()));
                            return;
                          }
                          bonField("datum", iso);
                          zetBonDatumTekst(isoNaarBeeld(iso));
                        }}
                      />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="bon-adres">Adres</label>
                      <input id="bon-adres" className={inputClass} value={bonForm.adres} onChange={(e) => bonField("adres", e.target.value)} placeholder="Straat en huisnummer" />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="bon-woonplaats">Woonplaats</label>
                      <input id="bon-woonplaats" className={inputClass} value={bonForm.woonplaats} onChange={(e) => bonField("woonplaats", e.target.value)} placeholder="Woonplaats" />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="bon-telefoon">Telefoonnummer</label>
                      <input id="bon-telefoon" className={inputClass} value={bonForm.telefoon} onChange={(e) => bonField("telefoon", e.target.value)} placeholder="Telefoonnummer" />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="bon-nummer">Bonnummer</label>
                      <input id="bon-nummer" className={inputClass} value={bonForm.bonnummer} onChange={(e) => bonField("bonnummer", e.target.value)} placeholder="Bijv. 1842 of CT480561" />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="bon-pasnummer">Pasnummer</label>
                      <input id="bon-pasnummer" className={inputClass} value={bonForm.pasnummer} onChange={(e) => bonField("pasnummer", e.target.value)} placeholder="Bijv. 1270" />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="bon-betaalmethode">Betaalmethode</label>
                      <input id="bon-betaalmethode" className={inputClass} value={bonForm.betaalmethode} onChange={(e) => bonField("betaalmethode", e.target.value)} placeholder="Bijv. Apple Pay" />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="bon-totaal">Totaalbedrag *</label>
                      <div className="veld-underline mt-1 flex h-9 items-center gap-1 text-[14px] text-ink">
                        <span aria-hidden="true">€</span>
                        <input
                          id="bon-totaal"
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min="0"
                          className="w-full min-w-0 bg-transparent px-0 py-0 text-[14px] text-ink outline-none"
                          value={bonForm.totaal}
                          onChange={(e) => bonField("totaal", e.target.value)}
                          placeholder="0,00"
                        />
                      </div>
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="bon-valuta">Valuta</label>
                      <input id="bon-valuta" className={inputClass} value={bonForm.valuta} onChange={(e) => bonField("valuta", e.target.value)} placeholder="EUR" />
                    </div>
                  </div>
                  <div className="mt-5">
                    <p className={labelClass}>Regels op de bon</p>
                    <div className="mt-2 space-y-2">
                      {bonForm.lines.map((regel, index) => (
                        <div key={index} className="flex items-center gap-2">
                          <input
                            aria-label={`Omschrijving regel ${index + 1}`}
                            className="veld-underline h-9 min-w-0 flex-1 px-0 py-0 text-[14px] text-ink"
                            value={regel.description}
                            onChange={(e) => bonRegel(index, "description", e.target.value)}
                            placeholder="Omschrijving"
                          />
                          <input
                            aria-label={`Bedrag regel ${index + 1}`}
                            inputMode="decimal"
                            className="veld-underline h-9 w-24 px-0 py-0 text-right text-[14px] text-ink"
                            value={regel.amount}
                            onChange={(e) => bonRegel(index, "amount", e.target.value)}
                            placeholder="0,00"
                          />
                          <button type="button" aria-label="Regel verwijderen" title="Regel verwijderen"
                            onClick={() => zetBonForm((current) => current ? { ...current, lines: current.lines.filter((_, i) => i !== index) } : current)}
                            className="focus-ring size-8 shrink-0 rounded-full text-[18px] text-[var(--muted)]">×</button>
                        </div>
                      ))}
                      <button type="button"
                        onClick={() => zetBonForm((current) => current ? { ...current, lines: [...current.lines, { description: "", amount: "" }] } : current)}
                        className="focus-ring text-[13px] font-medium text-[var(--blue)]">
                        + Regel toevoegen
                      </button>
                    </div>
                  </div>
                </div>

                {!bonValid ? (
                  <p className="mb-3 text-center text-[12px] font-medium text-[var(--danger)]">
                    Vul een geldige datum en een geldig totaalbedrag in om op te slaan.
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => void saveBonnetje()}
                    disabled={!bonValid || stage === "saving"}
                    className="btn-primary focus-ring rounded-full px-5 py-2.5 text-[14px] disabled:opacity-50"
                  >
                    {stage === "saving" ? "Opslaan…" : "Bonnetje opslaan"}
                  </button>
                  <button type="button" onClick={reset} className="focus-ring rounded-full px-4 py-2.5 text-[13px] text-[var(--muted)]">
                    Annuleren
                  </button>
                  {error ? <p className="text-[13px] text-[var(--danger)]">{error}</p> : null}
                </div>
              </> : null}
            </section>
          </div>
        ) : null
      ) : null}

    </div>
  );
}
