"use client";
import { useState } from "react";
import { Content, type InvoicePreview } from "./AtelierContent";
import { BetaalVelden } from "./BetaalVelden";
import { defineComponent } from "@openuidev/react-lang";
import { QRCodeSVG } from "qrcode.react";
import { z } from "zod/v4";
import { generateEPCQRString, isValidIban } from "@/lib/epc";
import { hoofdletter } from "@/lib/tekst";
import type { MailAssessment } from "@/lib/agent/types";

/**
 * Mobiel alternatief voor de QR: de betaalgegevens per veld, zodat je ze in je
 * bank-app kunt plakken.
 */
function BetaalKnop({naam, iban, bedrag, kenmerk}: {naam:string; iban:string; bedrag:string; kenmerk:string}) {
  const [open, setOpen] = useState(false);
  return <div className="atelier-nu-betalen">
    <button type="button" className="primary" onClick={()=>setOpen(true)}>Nu betalen</button>
    <p>Kopieer de velden naar je bank-app.</p>
    <BetaalVelden open={open} onOpenChange={setOpen} naam={naam} iban={iban} bedrag={bedrag} kenmerk={kenmerk}/>
  </div>;
}

export const Payment = defineComponent({
  name: "Betaling", description: "Betaalgegevens van deze factuur",
  props: z.object({ amount:z.string(), recipient:z.string(), reference:z.string(), payload:z.string(), note:z.string(), iban:z.string() }),
  component: ({props}) => <section className="atelier-payment">
    <div><small>Betalingsgegevens</small><h3>{props.amount}</h3><b>{props.recipient}</b>
      {props.reference && <p>Kenmerk · {props.reference}</p>}{props.note && <p>{props.note}</p>}</div>
    {props.payload && <figure className="atelier-qr"><QRCodeSVG value={props.payload} size={132} level="M" marginSize={4} aria-label="SEPA-betaalcode"/>
      <figcaption>Scan met je bankapp</figcaption></figure>}
    <BetaalKnop naam={props.recipient} iban={props.iban} bedrag={props.amount} kenmerk={props.reference}/>
  </section>,
});

const Line = defineComponent({
  name:"Factuurregel", description:"Een regel van de oorspronkelijke factuur",
  props:z.object({description:z.string(),amount:z.string()}),
  component:({props})=><tr><td>{props.description}</td><td>{props.amount}</td></tr>,
});
const Lines = defineComponent({
  name:"Specificatie", description:"Gespecificeerde werkzaamheden of producten",
  props:z.object({rows:z.array(Line.ref)}),
  component:({props,renderNode})=><table><thead><tr><th>Omschrijving</th><th>Bedrag</th></tr></thead><tbody>{renderNode(props.rows)}</tbody></table>,
});
const Totals = defineComponent({
  name:"Bedragen", description:"Btw en factuurtotaal",props:z.object({vat:z.string(),total:z.string()}),
  component:({props})=><footer>{props.vat && <p>Btw <span>{props.vat}</span></p>}
    {props.total && <p><b>Totaal</b><strong>{props.total}</strong></p>}</footer>,
});
const Bekeuring = defineComponent({
  name:"Bekeuring", description:"Gegevens van een bekeuring (kenteken en overtreding)",
  props:z.object({kenteken:z.string(), overtreding:z.string(), bedrag:z.string().optional()}),
  component:({props})=><section className="atelier-fine">
    <dl>
      {props.kenteken && <div><dt>Kenteken</dt><dd>{props.kenteken}</dd></div>}
      {props.overtreding && <div><dt>Overtreding</dt><dd>{hoofdletter(props.overtreding)}</dd></div>}
      {props.bedrag && <div><dt>Bedrag</dt><dd>{props.bedrag}</dd></div>}
    </dl>
  </section>,
});
export const Invoice = defineComponent({
  name:"Factuur", description:"Factuurdocument",props:z.object({supplier:z.string(),number:z.string(),date:z.string(),due:z.string(),title:z.string().optional(),sections:z.array(z.union([Lines.ref,Totals.ref,Content.ref,Bekeuring.ref]))}),
  component:({props,renderNode})=><section className="atelier-invoice"><header><div><small>{props.supplier}</small><h3>{props.title || "Factuur"}</h3></div>
      <dl>{[["Factuurnummer",props.number],["Factuurdatum",props.date],["Vervaldatum",props.due]].map(([label,value])=>value && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></header>
      {renderNode(props.sections)}</section>,
});
export const invoiceComponents = [Payment, Invoice, Lines, Line, Totals, Bekeuring];

export function invoiceDocument(item:MailAssessment, blocks:string[] = [], preview:InvoicePreview = {}) {
  const inv = item.invoice!;
  const currency = inv.currency?.trim().toUpperCase();
  const money = (n?:number) => n == null ? "" : /^([A-Z]{3})$/.test(currency || "")
    ? new Intl.NumberFormat("nl-NL",{style:"currency",currency,maximumFractionDigits:Math.max(2,String(n).split(".")[1]?.length || 0)}).format(n)
    : n.toLocaleString("nl-NL",{maximumFractionDigits:20});
  const args = (...values:(string|undefined)[]) => values.map(v=>JSON.stringify(v ?? "")).join(", ");
  const supplier = inv.supplier || item.from;
  const reference = inv.reference || inv.invoiceNumber;
  // Datums in de factuurkop als dd-mm-jjjj tonen, ook als de opslag iso is.
  const datum = (waarde?: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((waarde ?? "").trim());
    return m ? `${m[3]}-${m[2]}-${m[1]}` : (waarde ?? "");
  };
  // Een bekeuring is geen gewone factuur: laat kenteken en overtreding zien,
  // ook als er geen factuurregels zijn. Zo blijft de inhoud begrijpelijk.
  const boete = Boolean(inv.kenteken || inv.overtreding || inv.korteOvertreding);
  const sections:string[] = [];
  if (boete) sections.push("Bekeuring(" + args(inv.kenteken || "", inv.overtreding || inv.korteOvertreding || "", money(inv.amount)) + ")");
  if (inv.lines?.length) sections.push("Specificatie([" + inv.lines.map(line =>
    "Factuurregel(" + args(line.description,money(line.amount)) + ")").join(", ") + "])");
  // De bedragenregel hoort direct onder de factuurtabel, niet helemaal onderaan
  // na alle mailtekst. Daarom splitsen we de inhoud rond de laatste tabel.
  const totaalCall = (preview.vat || preview.total || inv.vat != null || inv.amount != null)
    ? "Bedragen(" + args(preview.vat || money(inv.vat),preview.total || money(inv.amount)) + ")"
    : "";
  let tabelIndex = -1;
  for (let i = blocks.length - 1; i >= 0; i--) { if (blocks[i].startsWith("Tabel(")) { tabelIndex = i; break; } }
  if (totaalCall && tabelIndex >= 0) {
    const voor = blocks.slice(0, tabelIndex + 1);
    const na = blocks.slice(tabelIndex + 1);
    sections.push("Inhoud([" + voor.join(", ") + "])");
    sections.push(totaalCall);
    if (na.length) sections.push("Inhoud([" + na.join(", ") + "])");
  } else {
    if (blocks.length) sections.push("Inhoud([" + blocks.join(", ") + "])");
    if (totaalCall) sections.push(totaalCall);
  }

  const nodes:string[] = [];
  nodes.push("Factuur(" + args(preview.supplier || supplier,preview.number || inv.invoiceNumber,datum(preview.date || inv.invoiceDate),datum(preview.due || inv.dueDate),boete ? "Bekeuring" : "Factuur") + ", [" + sections.join(", ") + "])");
  // De betaalgegevens horen onder de factuurpreview, niet erboven.
  if (!item.paidAt && !item.handledByUser && inv.paymentStatus !== "paid_confirmed" && (!item.declaration || item.declaration === "none")) {
    const reason = !inv.iban ? "IBAN ontbreekt." : !isValidIban(inv.iban) ? "IBAN is ongeldig." :
      !inv.amount || inv.amount <= 0 ? "Positief betaalbedrag ontbreekt." : currency !== "EUR" ? "Eurovaluta niet bevestigd." : !supplier ? "Ontvanger ontbreekt." : "";
    const payload = reason ? "" : generateEPCQRString({id:item.conversationId,recipient_name:supplier,iban:inv.iban!,amount:inv.amount!,reference:reference || ""});
    nodes.push("Betaling(" + args(money(inv.amount),supplier,reference,payload,reason && "Geen betaal-QR. " + reason,inv.iban ?? "") + ")");
  }
  // De actieknoppen horen onder de preview.
  nodes.push("Acties()");
  return "root = Bericht([" + nodes.join(", ") + "])";
}
