"use client";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createLibrary, defineComponent, Renderer } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { Bonnetje, Invoice, Payment, invoiceComponents, invoiceDocument } from "./AtelierInvoice";
import { Mail, MailVoet, call, type InvoicePreview, contentBlocks, contentComponents } from "./AtelierContent";
import type { MailAssessment } from "@/lib/agent/types";

export type MailPart = { name: string; part: string; messageId?: string; cid?: string; inline: boolean; preview?: "image" | "pdf" | "text" | "docx" | null };
export function partUrl(id: string, part: string, preview = false) {
  const params = new URLSearchParams({ id, part });
  if (preview) params.set("preview", "1");
  return "/api/gmail/berichtdelen?" + params;
}

const Slots = createContext<ReactNode>(null);
/** Het concept-antwoord, als los onderdeel in het berichtpaneel (onder de preview). */
const ConceptSlot = createContext<ReactNode>(null);
const GesprekSlot = createContext<ReactNode>(null);
const Gesprek = defineComponent({name:"Gesprek", description:"Voorgeschiedenis van de e-mail", props:z.object({}), component:() => useContext(GesprekSlot)});
type Gespreksbericht = { id: string; from: string; fromMe: boolean; receivedAt: string; subject: string; text: string };
const Actions = defineComponent({name:"Acties", description:"Berichtacties", props:z.object({}), component:() => useContext(Slots)});
const Concept = defineComponent({name:"Concept", description:"AI-concept antwoord", props:z.object({}), component:() => useContext(ConceptSlot)});
const Message = defineComponent({name:"Bericht", description:"Berichtpaneel", props:z.object({parts:z.array(z.union([Actions.ref, Concept.ref, Gesprek.ref, Payment.ref, Invoice.ref, Bonnetje.ref, Mail.ref]))}),
  component:({props, renderNode}) => <div className="atelier-detail">{renderNode(props.parts)}</div>});
const library = createLibrary({root:"Bericht", components:[Message, Actions, Concept, Gesprek, ...contentComponents, ...invoiceComponents]});

export function AtelierDetail({item, parts, actions, concept, toonBeelden, documentvel}: {
  toonBeelden?:boolean;item:MailAssessment;parts:MailPart[];actions:ReactNode;concept?:ReactNode;documentvel?:boolean;
}) {
  const id = item.counterpartyMessageId || item.sourceMessageId;
  const [html,setHtml] = useState(item.bodyHtml || "");
  const [body,setBody] = useState(item.body || "");
  const [loading,setLoading] = useState(true);
  const [gesprek,setGesprek] = useState<Gespreksbericht[]>([]);
  useEffect(() => {
    if (!item.savedAt || item.source === "scan" || item.mailbox === "fixtures") return;
    const controller = new AbortController();
    fetch("/api/inbox/thread?volledig=1&conversationId=" + encodeURIComponent(item.conversationId),
      { signal: controller.signal, cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (!controller.signal.aborted && Array.isArray(d?.messages)) setGesprek(d.messages); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [item.conversationId,item.savedAt,item.source,item.mailbox]);
  const hoofdbericht = html || body ? id : gesprek.find(bericht => bericht.id === id && bericht.text)?.id
    ?? gesprek.find(bericht => !bericht.fromMe && bericht.text)?.id;
  const hoofdtekst = body || gesprek.find(bericht => bericht.id === hoofdbericht)?.text || "";
  const geschiedenis = gesprek.filter((bericht,index) => bericht.id !== hoofdbericht && bericht.text &&
    gesprek.findIndex(ander => ander.text === bericht.text) === index);
  const voorgeschiedenis = geschiedenis.length ? <details className="atelier-gesprek">
    <summary>Voorgeschiedenis ({geschiedenis.length})</summary>
    {geschiedenis.map(bericht => <article key={bericht.id} className="atelier-mail">
      <header><small>{bericht.fromMe ? "Jij" : bericht.from} · {new Date(bericht.receivedAt).toLocaleString("nl-NL")}</small>
        <h3>{bericht.subject}</h3></header>
      <div className="atelier-content whitespace-pre-line">{bericht.text}</div>
    </article>)}
  </details> : undefined;
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      if (item.source === "scan" || item.bodyHtml) return;
      const ids = [...new Set([id, item.sourceMessageId].filter(Boolean))];
      for (const berichtId of ids) {
        const url = "/api/inbox/preview?id=" + encodeURIComponent(berichtId);
        const response = await fetch(url,{signal:controller.signal});
        const opmaak = response.ok ? (await response.text()).trim() : "";
        if (opmaak) { if (!controller.signal.aborted) setHtml(opmaak); return; }
        if (!item.body) {
          const plain = await fetch(url + "&tekst=1",{signal:controller.signal});
          const tekst = plain.ok ? (await plain.text()).trim() : "";
          if (tekst) { if (!controller.signal.aborted) setBody(tekst); return; }
        }
      }
    }
    void read().catch(() => {}).finally(() => {if (!controller.signal.aborted) setLoading(false)});
    return () => controller.abort();
  },[id,item.sourceMessageId,item.source,item.bodyHtml,item.body]);
  const samen = documentvel && !item.invoice;
  const response = useMemo(() => {
    const preview:InvoicePreview = {};
    const blocks = contentBlocks(typeof document === "undefined" ? "" : html, hoofdtekst, cid => {
      let sleutel = cid.trim();
      try { sleutel = decodeURIComponent(sleutel); } catch { /* Gebruik de letterlijke content-ID. */ }
      sleutel = sleutel.replace(/^<|>$/g, "").toLowerCase();
      const file = sleutel && parts.find(p => p.cid?.toLowerCase() === sleutel && (!p.messageId || p.messageId === id));
      return file && partUrl(id,file.part);
    },item.invoice && !item.invoice.paymentRequest ? preview : undefined, toonBeelden, item.footerStart);
    if (item.invoice) return invoiceDocument(item,blocks,preview).replace("Acties()",
      (geschiedenis.length ? "Gesprek(), " : "") + (concept && documentvel ? "Concept(), " : "") + "Acties()");
    if (!blocks.length) {
      blocks.push(call("Alinea",loading ? "Bericht laden…" : "Berichtinhoud niet beschikbaar."));
      if (!loading && item.mailbox === "gmail") {
        blocks.push(call("Verwijzing", "Originele e-mail openen",
          "https://mail.google.com/mail/#all/" + encodeURIComponent(item.conversationId)));
      }
    }
    const kind = item.category === "newsletter" || item.unsubscribe ? "Nieuwsbrief" : "E-mail";
    return "root = Bericht([Mail(" + [kind,item.from,item.shortSubject || item.subject,item.receivedAt || ""].map(v=>JSON.stringify(v)).join(", ")
      + ", Inhoud([" + blocks.join(", ") + "])), " + (geschiedenis.length ? "Gesprek(), " : "")
      + (concept && !samen ? "Concept(), " : "") + "Acties()])";
  },[hoofdtekst,html,id,item,loading,parts,concept,samen,documentvel,toonBeelden,geschiedenis.length]);
  return <Slots.Provider value={actions}><ConceptSlot.Provider value={concept}><GesprekSlot.Provider value={voorgeschiedenis}>
    <MailVoet.Provider value={samen ? concept ?? null : undefined}>
    <Renderer library={library} response={response} isStreaming={false}>
      {documentvel ? <Renderer.Content className="gskin2-document-opmaak" /> : undefined}
    </Renderer>
    </MailVoet.Provider>
  </GesprekSlot.Provider></ConceptSlot.Provider></Slots.Provider>;
}
