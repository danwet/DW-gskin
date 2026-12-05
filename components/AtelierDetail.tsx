"use client";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createLibrary, defineComponent, Renderer } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { Invoice, Payment, invoiceComponents, invoiceDocument } from "./AtelierInvoice";
import { Mail, call, type InvoicePreview, contentBlocks, contentComponents } from "./AtelierContent";
import type { MailAssessment } from "@/lib/agent/types";

export type MailPart = { name: string; part: string; cid?: string; inline: boolean };
export function partUrl(id: string, part: string) {
  return "/api/gmail/berichtdelen?" + new URLSearchParams({id, part});
}

const Slots = createContext<ReactNode>(null);
const Actions = defineComponent({name:"Acties", description:"Berichtacties", props:z.object({}), component:() => useContext(Slots)});
const Message = defineComponent({name:"Bericht", description:"Berichtpaneel", props:z.object({parts:z.array(z.union([Actions.ref, Payment.ref, Invoice.ref, Mail.ref]))}),
  component:({props, renderNode}) => <div className="atelier-detail">{renderNode(props.parts)}</div>});
const library = createLibrary({root:"Bericht", components:[Message, Actions, ...contentComponents, ...invoiceComponents]});

export function AtelierDetail({item, parts, actions}: {item:MailAssessment;parts:MailPart[];actions:ReactNode}) {
  const id = item.counterpartyMessageId || item.sourceMessageId;
  const [html,setHtml] = useState(item.bodyHtml || "");
  const [body,setBody] = useState(item.body || "");
  const [loading,setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      if (item.source === "scan" || !id || item.bodyHtml) return;
      const url = "/api/inbox/preview?id=" + encodeURIComponent(id);
      const response = await fetch(url,{signal:controller.signal});
      if (response.ok) setHtml(await response.text());
      else if (!item.body) {
        const plain = await fetch(url + "&tekst=1",{signal:controller.signal});
        if (plain.ok) setBody(await plain.text());
      }
    }
    void read().catch(() => {}).finally(() => {if (!controller.signal.aborted) setLoading(false)});
    return () => controller.abort();
  },[id,item.source,item.bodyHtml,item.body]);
  const response = useMemo(() => {
    const preview:InvoicePreview = {};
    const blocks = contentBlocks(typeof document === "undefined" ? "" : html, body, cid => {
      const file = parts.find(p => p.cid === cid);
      return file && partUrl(id,file.part);
    },item.invoice ? preview : undefined);
    if (item.invoice) return invoiceDocument(item,blocks,preview);
    if (!blocks.length) blocks.push(call("Alinea",loading ? "Bericht laden…" : "Berichtinhoud niet beschikbaar."));
    const kind = item.category === "newsletter" || item.unsubscribe ? "Nieuwsbrief" : "E-mail";
    return "root = Bericht([Mail(" + [kind,item.from,item.shortSubject || item.subject].map(v=>JSON.stringify(v)).join(", ")
      + ", Inhoud([" + blocks.join(", ") + "])), Acties()])";
  },[body,html,id,item,loading,parts]);
  return <Slots.Provider value={actions}><Renderer library={library} response={response} isStreaming={false}/></Slots.Provider>;
}
