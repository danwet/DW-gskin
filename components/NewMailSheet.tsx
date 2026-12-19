"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Modal } from "@/components/kit/modal";
import { haalHandtekening, handtekeningUitCache } from "@/lib/handtekening";
import { useApp } from "./AppProvider";

const VELD =
  "veld-underline mt-1 px-0 py-2 text-[14px] text-ink placeholder:text-ink-muted";

/**
 * Een nieuwe mail: dezelfde opbouw als het concept in een gesprek, maar zonder
 * bestaand gesprek. Met de handtekening uit Instellingen, die je hier ook kunt
 * aanpassen voordat je verstuurt.
 */
type Doorgestuurd = { onderwerp:string; regels:string[]; tekst:string };

export function DoorstuurMail({id,onClose}:{id:string;onClose:()=>void}) {
  const [bron,zetBron] = useState<Doorgestuurd>();
  const [fout,zetFout] = useState(false);
  useEffect(()=>{
    const c = new AbortController();
    fetch("/api/inbox/preview?doorsturen=1&id="+encodeURIComponent(id),{signal:c.signal})
      .then(async r=>{
        if (!r.ok) throw new Error();
        const data = await r.json();
        if (!c.signal.aborted) zetBron(data);
      }).catch(()=>{if (!c.signal.aborted) zetFout(true);});
    return ()=>c.abort();
  },[id]);
  if (!bron) return <p className="p-5" role="status">{fout?"De oorspronkelijke e-mail kon niet worden opgehaald.":"E-mail ophalen…"}</p>;
  return <NewMailSheet embedded open onClose={onClose} doorsturen={bron}/>;
}

export function NewMailSheet({ open, onClose, embedded = false, doorsturen }: { doorsturen?:Doorgestuurd; open: boolean; onClose: () => void; embedded?: boolean }) {
  // Via de modal zelf, zodat ook "Verzenden" de sluitanimatie laat zien.
  const sluitRef = useRef<(() => void) | null>(null);
  const [aan, setAan] = useState("");
  const [cc, setCc] = useState("");
  const [bcc, setBcc] = useState("");
  const [onderwerp, setOnderwerp] = useState(doorsturen ? "Fwd: " + doorsturen.onderwerp : "");
  const [toonCc, setToonCc] = useState(false);
  const [tekst, setTekst] = useState("");
  const [bijlagen, setBijlagen] = useState<File[]>([]);
  const [sleep, setSleep] = useState(false);
  const [stand, setStand] = useState<"rust" | "bezig" | "klaar" | "fout">("rust");
  const [melding, setMelding] = useState<string | null>(null);
  const [beginHandtekening, setBeginHandtekening] = useState("");
  const invoer = useRef<HTMLInputElement>(null);
  const veld = useRef<HTMLDivElement>(null);
  const [handtekeningKlaar, setHandtekeningKlaar] = useState(false);
  const [spellBezig, setSpellBezig] = useState(false);
  const [actiesDoel, zetActiesDoel] = useState<HTMLElement | null>(null);
  const { settings, account } = useApp();
  useLayoutEffect(() => {
    if (!embedded) {
      zetActiesDoel(null);
      return;
    }
    zetActiesDoel(document.querySelector<HTMLElement>(".gskin2-documentvel-acties"));
  }, [embedded]);

  // Bij openen de handtekening voor het nieuwe bericht ophalen.
  useEffect(() => {
    if (!open) return;
    setTekst("");
    setStand("rust");
    setMelding(null);
    // De handtekening blijft bekend; zo opent de sheet direct op de juiste
    // hoogte in plaats van eerst leeg en daarna met handtekening.
    let alive = true;
    void (async () => {
      const schoon = handtekeningUitCache() ?? (await haalHandtekening());
      if (!alive) return;
      setBeginHandtekening((huidig) => huidig || schoon);
      setHandtekeningKlaar(true);
    })();
    return () => {
      alive = false;
    };
  }, [open]);

  // Alleen het bewerkbare veld beheert zijn inhoud. Na initialisatie mogen
  // React-renders de getypte tekst en cursorpositie niet overschrijven.
  const koppelVeld = useCallback((element: HTMLDivElement | null) => {
    veld.current = element;
    if (!element || !open) return;
    if (!element.hasChildNodes()) element.innerHTML = "<p><br></p>";
    if (!handtekeningKlaar || element.dataset.gevuld) return;

    const leeg = element.innerHTML === "<p><br></p>";
    const eerste = element.firstElementChild;
    element.dataset.gevuld = "1";
    if (beginHandtekening) {
      element.insertAdjacentHTML("beforeend",
        `<div class="handtekening" data-handtekening="1" style="margin-top:16px">${beginHandtekening}</div>`);
    }
    if (doorsturen) {
      const blok = document.createElement("div");
      blok.dataset.doorgestuurd = "1";
      blok.style.marginTop = "24px";
      const kop = document.createElement("strong");
      for (const regel of doorsturen.regels) kop.append(regel,document.createElement("br"));
      blok.append(kop,document.createElement("br"));
      for (const regel of doorsturen.tekst.split(/\r?\n/)) blok.append(regel,document.createElement("br"));
      element.append(blok);
    }
    if (!leeg || !eerste) return;

    element.focus();
    const bereik = document.createRange();
    bereik.setStart(eerste, 0);
    bereik.collapse(true);
    const selectie = window.getSelection();
    selectie?.removeAllRanges();
    selectie?.addRange(bereik);
  }, [open, handtekeningKlaar, beginHandtekening, doorsturen]);

  /** Alleen de getypte antwoordtekst: zonder handtekening en zonder doorgestuurd bericht. */
  const antwoordTekst = (element: HTMLElement) => {
    const kloon = element.cloneNode(true) as HTMLElement;
    kloon.querySelectorAll("[data-handtekening],[data-doorgestuurd]").forEach(blok => blok.remove());
    return kloon.innerText;
  };

  /**
   * De AI haalt de spelfouten eruit. De handtekening en het doorgestuurde
   * bericht blijven onaangeroerd: alleen de getypte antwoordtekst wordt vervangen.
   */
  const corrigeer = async () => {
    const element = veld.current;
    if (!element || spellBezig) return;
    const platte = antwoordTekst(element);
    if (!platte.trim()) return;

    setSpellBezig(true);
    setMelding(null);
    try {
      const response = await fetch("/api/agent/spell", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: platte }),
      });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; text?: string; error?: string } | null;
      if (!response.ok || !data?.ok || !data.text) {
        setMelding(data?.error ?? "De AI kon de tekst niet nakijken.");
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
      setTekst(data.text);
      setMelding(null);
    } catch {
      setMelding("De AI kon de tekst niet nakijken.");
    } finally {
      setSpellBezig(false);
    }
  };

  const voegToe = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBijlagen((huidig) => [...huidig, ...Array.from(files)].slice(0, 10));
  };

  const verstuur = async () => {
    setStand("bezig");
    setMelding(null);
    try {
      const vorm = new FormData();
      vorm.set("to", aan);
      vorm.set("cc", toonCc ? cc : "");
      vorm.set("bcc", toonCc ? bcc : "");
      vorm.set("subject", onderwerp);
      vorm.set("body", veld.current?.innerText ?? tekst);
      vorm.set("html", veld.current?.innerHTML ?? tekst);
      vorm.set("signature", "included");
      // De volledige naam uit Instellingen gaat als afzender mee.
      // Naam uit Instellingen, anders de naam uit je account.
      vorm.set("fromName", (settings.emailName ?? "").trim() || (account?.name ?? "").trim());
      for (const bestand of bijlagen) vorm.append("files", bestand);

      const response = await fetch("/api/gmail/compose", { method: "POST", body: vorm });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !data?.ok) {
        setStand("fout");
        setMelding(data?.error ?? "Versturen mislukte.");
        return;
      }
      setStand("klaar");
      setMelding("Verstuurd.");
      setAan("");
      setCc("");
      setBcc("");
      setOnderwerp("");
      setTekst("");
      setBijlagen([]);
      (sluitRef.current ?? onClose)();
    } catch {
      setStand("fout");
      setMelding("Versturen mislukte: geen verbinding.");
    }
  };

  const voet = (
    <div className="gskin2-compose-voet flex w-full flex-col items-center gap-2">
      {melding ? <p className="text-center text-[13px] text-[var(--muted)]">{melding}</p> : null}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void verstuur()}
          disabled={stand === "bezig" || !handtekeningKlaar || !aan.trim() || !onderwerp.trim()}
          className="btn-primary focus-ring rounded-full px-5 py-2 text-[14px] disabled:opacity-60"
        >
          {stand === "bezig" ? "Versturen…" : "Versturen"}
        </button>
      </div>
    </div>
  );
  const aiKnop = (
    <button
      type="button"
      onClick={() => void corrigeer()}
      disabled={spellBezig || !tekst.trim()}
      aria-label="Spelfouten verbeteren"
      title="Spelfouten verbeteren"
      className="gskin2-compose-ai glass-chip focus-ring !absolute top-0 right-0 z-10 grid h-8 w-8 place-items-center rounded-full text-[var(--ink)] disabled:opacity-50"
    >
      {spellBezig ? (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" />
        </svg>
      ) : (
        <SparklesIcon />
      )}
    </button>
  );
  const velden = (
    <div className={"gskin2-compose-formulier gskin2-mailpapier" + (embedded ? "" : " gskin2-mailpapier-vel") + " mx-[5%] flex flex-col gap-4 pb-3"}>
      <div className="gskin2-compose-kop flex flex-col gap-4">
        <div>
          <label htmlFor="nieuw-aan" className="text-[11px] font-medium tracking-[0.14em] text-[var(--muted)] uppercase">
            Aan
          </label>
          <input
            id="nieuw-aan"
            value={aan}
            onChange={(event) => setAan(event.target.value)}
            placeholder="naam@voorbeeld.nl"
            autoComplete="off"
            className={VELD}
          />
        </div>

        {toonCc ? (
          <>
            <div>
              <label htmlFor="nieuw-cc" className="text-[11px] font-medium tracking-[0.14em] text-[var(--muted)] uppercase">
                CC
              </label>
              <input id="nieuw-cc" value={cc} onChange={(event) => setCc(event.target.value)} className={VELD} />
            </div>
            <div>
              <label htmlFor="nieuw-bcc" className="text-[11px] font-medium tracking-[0.14em] text-[var(--muted)] uppercase">
                BCC
              </label>
              <input id="nieuw-bcc" value={bcc} onChange={(event) => setBcc(event.target.value)} className={VELD} />
            </div>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setToonCc(true)}
            className="self-start text-[12px] font-medium text-[var(--blue)]"
          >
            + CC / BCC
          </button>
        )}

        <div>
          <label
            htmlFor="nieuw-onderwerp"
            className="text-[11px] font-medium tracking-[0.14em] text-[var(--muted)] uppercase"
          >
            Onderwerp
          </label>
          <input
            id="nieuw-onderwerp"
            value={onderwerp}
            onChange={(event) => setOnderwerp(event.target.value)}
            className={VELD}
          />
        </div>
      </div>

      <div className="gskin2-compose-body flex flex-col gap-[10px]">
        {aiKnop}
        <div className="gskin2-compose-scroll flex flex-col gap-[10px]">
          <div className="veld-underline relative min-w-0 flex-1 px-0 py-2">
            <div
              ref={koppelVeld}
              contentEditable
              role="textbox"
              aria-multiline="true"
              aria-label="Bericht"
              suppressContentEditableWarning
              onInput={(event) => setTekst(antwoordTekst(event.currentTarget))}
              className="min-h-[120px] w-full overflow-x-hidden break-words bg-transparent pr-10 text-[14px] leading-6 text-[var(--ink)] touch-pan-y outline-none [font-family:Helvetica,Arial,sans-serif] [&_a]:text-[var(--blue)] [&_a]:underline"
            />
          </div>
        </div>
      </div>

      <div className="gskin2-compose-bijlagen">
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
          className={`gskin2-bijlage-upload flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-4 text-center transition-colors ${
            sleep ? "border-[var(--blue)] bg-[var(--blue-soft)]" : "border-[var(--line)]"
          }`}
        >
          <p className="text-[12px] text-[var(--muted)]">Sleep bestanden hierheen, maximaal 25MB</p>
          <button
            type="button"
            onClick={() => invoer.current?.click()}
            className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[12px]"
          >
            Kies bestanden
          </button>
          <input
            ref={invoer}
            type="file"
            multiple
            className="hidden"
            onChange={(event) => voegToe(event.target.files)}
          />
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
    </div>
  );

  if (embedded) {
    return (
      <div className="plan-form gskin2-openui-compose">
        <div className="plan-form-velden">{velden}</div>
        {actiesDoel ? createPortal(voet, actiesDoel) : voet}
      </div>
    );
  }
  return (
    <Modal
      open={open && handtekeningKlaar}
      sluitRef={sluitRef}
      onOpenChange={(value) => !value && onClose()}
      title="Nieuwe mail"
      beschrijving=""
      className="max-w-4xl"
      opInhoud
      inhoudVast
      voet={voet}
    >
      {velden}
    </Modal>
  );
}

/** Platte tekst naar HTML-alinea's. */
export function escapeHtml(text: string): string {
  const schoon = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const blokken = /\n\s*\n/.test(schoon) ? schoon.split(/\n\s*\n+/) : schoon.split(/\n/);
  return blokken
    .map((blok) => blok.trim())
    .filter(Boolean)
    .map((blok) => `<p>${blok.replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/** Twee sterretjes, het bekende teken voor AI. */
export function SparklesIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M11 3l1.9 4.6L17.5 9.5 12.9 11.4 11 16l-1.9-4.6L4.5 9.5l4.6-1.9L11 3z" />
      <path d="M18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9L18 14z" />
    </svg>
  );
}
