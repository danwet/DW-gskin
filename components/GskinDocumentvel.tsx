"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useInbox } from "./AgentInbox";
import { DoorstuurMail } from "./NewMailSheet";
import { Panel } from "./AtelierList";
import type { MailAssessment } from "@/lib/agent/types";

type Document = { sleutel: string; titel: string; inhoud: ReactNode; metKader?: boolean; onSluiten?: () => void };
type OpenDocument = Document & { bron: HTMLElement; x: number; y: number };
const DocumentContext = createContext<{
  sleutel?: string;
  open: (event: MouseEvent<HTMLElement>, document: Document) => void;
  sluit: () => void;
  actiesDoel?: HTMLElement | null;
} | null>(null);

export const useGskinDocumentvel = () => useContext(DocumentContext);

// Brug voor knoppen buiten de provider (bijv. de compose-knop in AppShell):
// het documentvel registreert hier zijn `open`/`sluit`-functies zodra hij actief is.
let openDocumentvel: ((event: MouseEvent<HTMLElement>, document: Document) => void) | null = null;
let sluitDocumentvel: (() => void) | null = null;
export function openGskinDocumentvel(event: MouseEvent<HTMLElement>, document: Document): boolean {
  if (!openDocumentvel) return false;
  openDocumentvel(event, document);
  return true;
}
export function sluitGskinDocumentvel() {
  sluitDocumentvel?.();
}

export function GskinMailDocument({ item }: { item: MailAssessment }) {
  const documentvel = useGskinDocumentvel();
  const inbox = useInbox();
  const actueel = inbox.items.find(mail => mail.conversationId === item.conversationId) ?? item;
  return <Panel inline bijlagenBekijken documentvel onDoorsturen={event=>{
    const id = actueel.counterpartyMessageId || actueel.sourceMessageId;
    documentvel?.open(event, {
      sleutel:"doorsturen:"+id, titel:"Doorsturen", metKader:true,
      inhoud:<DoorstuurMail id={id} onClose={sluitGskinDocumentvel}/>,
    });
  }} actiesDoel={documentvel?.actiesDoel} item={actueel} onUpdate={inbox.updateItem}
    onRemove={inbox.removeItem} onTerug={inbox.herstelItem} onActie={() => documentvel?.sluit()} onFout={inbox.setNotice} />;
}

function bronZichtbaar(bron: HTMLElement) {
  if (!bron.isConnected || bron.closest("[inert]") || bron.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) return false;
  const r = bron.getBoundingClientRect();
  let links = Math.max(0, r.left), rechts = Math.min(innerWidth, r.right);
  let boven = Math.max(0, r.top), onder = Math.min(innerHeight, r.bottom);
  for (let ouder = bron.parentElement; ouder; ouder = ouder.parentElement) {
    const stijl = getComputedStyle(ouder);
    if (stijl.overflowX === "visible" && stijl.overflowY === "visible") continue;
    const grens = ouder.getBoundingClientRect();
    if (stijl.overflowX !== "visible") {
      links = Math.max(links, grens.left);
      rechts = Math.min(rechts, grens.right);
    }
    if (stijl.overflowY !== "visible") {
      boven = Math.max(boven, grens.top);
      onder = Math.min(onder, grens.bottom);
    }
  }
  return rechts > links && onder > boven;
}

function kleinVel(x: number, y: number, kader: DOMRect) {
  const schaal = .13;
  return `translate(${x - kader.left - kader.width * schaal / 2}px, ${y - kader.top - kader.height * schaal / 2}px) scale(${schaal})`;
}

const beweging = { duration: 280, easing: "cubic-bezier(.2,.8,.2,1)" };
const sluitBeweging = { duration: 190, easing: "linear" };
const minderBeweging = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function GskinDocumentvel({ bestemming, actief, children }: {
  bestemming: RefObject<HTMLDivElement | null>; actief: boolean; children: ReactNode;
}) {
  const [document, zetDocument] = useState<OpenDocument | null>(null);
  const [actiesDoel, zetActiesDoel] = useState<HTMLDivElement | null>(null);
  const vel = useRef<HTMLElement>(null);
  const animatie = useRef<Animation | null>(null);
  const sluitBezig = useRef(false);
  const sluitDocument = useRef<((herstelFocus: boolean) => void) | null>(null);

  function open(event: MouseEvent<HTMLElement>, nieuw: Document) {
    const bron = event.currentTarget;
    // Zelfde document (zelfde sleutel) nog eens openen = weer dichtklappen, ook
    // als de knop intussen opnieuw is gerenderd (bron-node verschilt dan).
    if (document?.sleutel === nieuw.sleutel && !sluitBezig.current) {
      sluitDocument.current?.(true);
      return;
    }
    if (document && document.sleutel !== nieuw.sleutel && !sluitBezig.current) document.onSluiten?.();
    const r = bron.getBoundingClientRect();
    zetDocument({
      ...nieuw, bron,
      x: event.detail ? event.clientX : r.left + r.width / 2,
      y: event.detail ? event.clientY : r.top + r.height / 2,
    });
  }

  useLayoutEffect(() => {
    const element = vel.current, vak = bestemming.current;
    if (!actief || !document || !element || !vak) return;
    sluitBezig.current = false;
    const tijdlijn = () => vak.parentElement?.querySelector(".komend-as");
    const kolommen = vak.closest<HTMLElement>(".gskin2-columns");
    const volgBestemming = () => {
      const r = vak.getBoundingClientRect();
      const as = tijdlijn()?.getBoundingClientRect();
      const lijnGrens = as ? as.top - 20 : Infinity;
      const onder = Math.min(r.bottom, innerHeight, lijnGrens);
      // Alleen met een losgekoppelde linkerkolom worden OpenUI-vellen 30%
      // smaller. Een tijdelijke hover-peek verandert de maat niet. Naast de
      // vastgepinde kolom behouden we exact de oorspronkelijke geometrie.
      const linksZweeft = kolommen?.dataset.linksWeg === "true";
      const oudeLinks = linksZweeft ? r.left : r.left - 8;
      const oudeBreedte = linksZweeft ? r.width : r.width * 1.1;
      const marge = 12;
      const vastDesktop = innerWidth >= 1024 && !linksZweeft;
      const voorkeurBreedte = innerWidth >= 1024 && linksZweeft
        ? Math.max(oudeBreedte * .7, Math.min(360, oudeBreedte))
        : oudeBreedte;
      const breedte = vastDesktop ? oudeBreedte : Math.min(voorkeurBreedte, Math.max(0, innerWidth - 2 * marge));
      const verschuiving = innerWidth >= 1024 && linksZweeft ? 20 : 0;
      const links = vastDesktop ? oudeLinks : Math.max(marge, Math.min(oudeLinks + (oudeBreedte - breedte) / 2 + verschuiving, innerWidth - marge - breedte));
      Object.assign(element.style, {
        left: `${links}px`, top: `${r.top}px`, width: `${breedte}px`,
        height: `${Math.max(0, onder - r.top)}px`,
      });
    };
    volgBestemming();
    if (!minderBeweging()) {
      animatie.current = element.animate([
        { transform: kleinVel(document.x, document.y, element.getBoundingClientRect()) },
        { transform: "none" },
      ], beweging);
    }
    element.focus({ preventScroll: true });
    const observer = new ResizeObserver(volgBestemming);
    observer.observe(vak);
    const kolommenObserver = new MutationObserver(volgBestemming);
    if (kolommen) kolommenObserver.observe(kolommen, { attributes: true, attributeFilter: ["data-links-weg", "data-links-peek", "data-links-overgang"] });
    const tijdlijnObserver = new ResizeObserver(volgBestemming);
    function volgTijdlijn() {
      tijdlijnObserver.disconnect();
      const baan = tijdlijn()?.parentElement;
      if (baan) tijdlijnObserver.observe(baan);
      volgBestemming();
    }
    const wijzigingen = new MutationObserver(volgTijdlijn);
    if (vak.parentElement) wijzigingen.observe(vak.parentElement, { childList: true });
    volgTijdlijn();
    window.addEventListener("resize", volgBestemming);
    window.addEventListener("scroll", volgBestemming, true);

    function sluit(herstelFocus: boolean) {
      if (sluitBezig.current || !element || !document) return;
      sluitBezig.current = true;
      document.onSluiten?.();
      animatie.current?.cancel();
      const herstel = () => {
        zetDocument(huidig => huidig === document ? null : huidig);
        if (herstelFocus && bronZichtbaar(document.bron)) document.bron.focus({ preventScroll: true });
      };
      if (minderBeweging()) {
        herstel();
        return;
      }
      const r = document.bron.getBoundingClientRect();
      const eind = bronZichtbaar(document.bron)
        ? { transform: kleinVel(r.left + r.width / 2, r.top + r.height / 2, element.getBoundingClientRect()), opacity: 0 }
        : { opacity: 0 };
      animatie.current = element.animate([{ transform: "none", opacity: 1 }, eind], { ...sluitBeweging, fill: "forwards" });
      animatie.current.onfinish = herstel;
    }
    sluitDocument.current = sluit;
    const dialoogOpen = () => window.document.querySelector("dialog[open], [role=dialog][data-state=open]");
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || dialoogOpen() ||
          element?.querySelector("[data-gskin-lokaal-popup]") || window.document.querySelector("[data-gskin-lokaal-popup]")) return;
      event.preventDefault();
      sluit(true);
    }
    function klikBuiten(event: globalThis.MouseEvent) {
      const doel = event.target;
      if (!(doel instanceof Node) || !element || element.contains(doel) ||
          dialoogOpen() ||
          window.document.querySelector("[data-gskin-lokaal-popup]")) return;
      // Only a deliberate, explicitly marked document-list trigger may replace
      // the open paper. Keep ordinary outside clicks consumed and close-only.
      const bron = doel instanceof Element ? doel.closest<HTMLButtonElement>("button[data-gskin-document-list-bron][aria-haspopup=dialog]") : null;
      if (bron && !bron.disabled && bron.getAttribute("aria-disabled") !== "true" && bronZichtbaar(bron)) return;
      // A dedicated reversible Newsy topic action is independent of the open
      // paper. Its own confirmed receipt closes only that exact dossier.
      const onderwerp=doel instanceof Element?doel.closest<HTMLButtonElement>(".newsy-dossiers button[data-newsy-topic-action]"):null;
      if(onderwerp&&!onderwerp.disabled&&bronZichtbaar(onderwerp))return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      sluit(!!document?.sleutel.startsWith("postvak:"));
    }
    window.addEventListener("keydown", escape, true);
    window.addEventListener("click", klikBuiten, true);
    return () => {
      sluitDocument.current = null;
      observer.disconnect();
      kolommenObserver.disconnect();
      tijdlijnObserver.disconnect();
      wijzigingen.disconnect();
      window.removeEventListener("resize", volgBestemming);
      window.removeEventListener("scroll", volgBestemming, true);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("click", klikBuiten, true);
      animatie.current?.cancel();
    };
  }, [actief, bestemming, document]);

  useLayoutEffect(() => {
    if (!actief) zetDocument(null);
  }, [actief]);

  useLayoutEffect(() => {
    openDocumentvel = actief ? open : null;
    sluitDocumentvel = actief ? () => sluitDocument.current?.(false) : null;
    return () => {
      if (openDocumentvel === open) openDocumentvel = null;
      sluitDocumentvel = null;
    };
  }, [actief, document]);

  const sluit = () => sluitDocument.current?.(false);
  const portalDoel = typeof window === "undefined"
    ? null
    : window.document.querySelector<HTMLElement>(".gskin2-dashboard") ?? window.document.body;

  return <DocumentContext.Provider value={actief ? { sleutel: document?.sleutel, open, sluit, actiesDoel } : null}>
    {children}
    {actief && document && portalDoel && createPortal(
      <section ref={vel} className="gskin2-documentvel" role="dialog" tabIndex={-1} aria-label={document.titel}>
        <div className="gskin2-documentvel-inhoud" key={document.sleutel}>
          {document.metKader
            ? <div className="atelier-mail gskin2-document-formulier">{document.inhoud}</div>
            : document.inhoud}
        </div>
        <div ref={zetActiesDoel} className="gskin2-documentvel-acties" />
      </section>, portalDoel,
    )}
  </DocumentContext.Provider>;
}
