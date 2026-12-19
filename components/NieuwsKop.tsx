"use client";

import { useEffect, useRef, useState } from "react";
import { nieuwsDatum } from "@/lib/media";
import { nieuwsbron } from "@/lib/agent/dagbriefing";
import type { MailAssessment } from "@/lib/agent/types";
import { netteTitel } from "@/lib/schrijfregel";
import { partUrl, type MailPart } from "./AtelierDetail";
import { MailLijnIcoon } from "./gskin-lijn-iconen";

type Beeld = { url: string; logo: boolean };

function extern(src?: string) {
  if (!src || !/^https:\/\//i.test(src)) return;
  try {
    const url = new URL(src.replaceAll("&amp;", "&"));
    if (url.username || url.password || url.port || !url.hostname.includes(".") ||
        /(?:^|\.)(?:localhost|local|internal)$|^\d+\./i.test(url.hostname) ||
        /(?:pixel|track|beacon|\/open[.?/]|\/wf\/open|\/o\/|unsubscribe|spacer|facebook|instagram|linkedin|twitter|social[-_]|[?&](?:email|recipient|uid|token)=)/i.test(url.href)) return;
    return url.href;
  } catch { return; }
}

function kandidaten(html: string, logoUrl?: string) {
  // Een los template laadt geen afbeeldingen of andere inhoud van de afzender.
  const template = document.createElement("template");
  template.innerHTML = html;
  const fotos: Beeld[] = [], logos: Beeld[] = [];
  for (const img of template.content.querySelectorAll("img")) {
    const src = img.getAttribute("src")?.trim() ?? "";
    const url = /^cid:/i.test(src) ? src : extern(src);
    if (!url || img.closest("[hidden]") || img.style.display === "none" || img.style.visibility === "hidden") continue;
    const w = img.width, h = img.height;
    const hint = [img.alt,img.className,src.split("?")[0]].join(" ");
    if ((w && w < 48) || (h && h < 24) || /(?:icon|emoji|button|badge|divider|spacer)/i.test(hint)) continue;
    if (/logo|wordmark|beeldmerk/i.test(hint) || (w && h && w/h > 3.5)) {
      logos.push({url,logo:true});
    } else if ((!w || w >= 180) && (!h || h >= 90) && (w >= 180 || h >= 90 || /hero|photo|foto|cover|\.jpe?g/i.test(hint))) {
      fotos.push({url,logo:false});
    }
  }
  const bekend = extern(logoUrl);
  if (bekend) logos.push({url:bekend,logo:true});
  return [...fotos.slice(0,1), ...logos].filter((b,i,a) => a.findIndex(x => x.url === b.url) === i).slice(0,3);
}

export function NieuwsKop({item, nieuweMail, opDatum}: {opDatum?:(id:string,tijd:number)=>void; item: MailAssessment; nieuweMail?: boolean}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [beelden, zetBeelden] = useState<Beeld[]>([]);
  const id = item.counterpartyMessageId || item.sourceMessageId;
  const bron = nieuwsbron(item);
  const [verzonden,zetVerzonden]=useState<number|null>(null);
  useEffect(()=>{
    if (item.mailbox!=="gmail" || !id) return;
    const c=new AbortController();
    fetch("/api/gmail/verzenddatum?id="+encodeURIComponent(id),{signal:c.signal})
      .then(async r=>r.ok ? (await r.json()).datum : null)
      .then(d=>{if (!c.signal.aborted && Number.isFinite(d)) { if(opDatum) opDatum(id,d); else zetVerzonden(d); }})
      .catch(()=>{ /* De ontvangstdatum blijft zichtbaar. */ });
    return ()=>c.abort();
  },[id,item.mailbox,opDatum]);
  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    async function lees() {
      let html = item.bodyHtml ?? "";
      if (!html && item.mailbox === "gmail" && id && item.hasHtml !== false) {
        const res = await fetch("/api/inbox/preview?id="+encodeURIComponent(id),{signal}).catch(()=>null);
        if (res?.ok) html = await res.text();
      }
      if (signal.aborted) return;
      const lijst = kandidaten(html,item.logoUrl);
      if (id && item.mailbox === "gmail" && lijst.some(b => /^cid:/i.test(b.url))) {
        const res = await fetch("/api/gmail/berichtdelen?id="+encodeURIComponent(id),{signal}).catch(()=>null);
        const delen: MailPart[] = res?.ok ? await res.json() : [];
        for (const b of lijst) {
          if (!/^cid:/i.test(b.url)) continue;
          const deel = delen.find(d => d.cid?.toLowerCase() === b.url.slice(4).toLowerCase());
          b.url = deel ? partUrl(id,deel.part) : "";
        }
      }
      if (!signal.aborted) zetBeelden(lijst.filter(b => b.url && !/^cid:/i.test(b.url)));
    }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      observer.disconnect();
      void lees().catch(() => { if (!signal.aborted) zetBeelden(kandidaten("",item.logoUrl)); });
    });
    observer.observe(ref.current!);
    return () => { observer.disconnect(); controller.abort(); };
  },[id,item.bodyHtml,item.hasHtml,item.logoUrl,item.mailbox]);
  const beeld = beelden[0];
  const volgende = () => zetBeelden(lijst => lijst.slice(1));
  return <span ref={ref} className="gskin2-nieuwskop">
    <span className="gskin2-nieuwstekst">
      <small><MailLijnIcoon item={item} nieuweMail={nieuweMail}/>{bron}{!opDatum && nieuwsDatum(verzonden ?? Date.parse(item.receivedAt))}</small>
      <span>{netteTitel(item.subject || item.shortSubject || "Nieuwsbrief", { van: item.from, fromEmail: item.fromEmail })}</span>
    </span>
    {beeld && <img key={beeld.url} alt="" data-logo={beeld.logo} src={beeld.url}
      referrerPolicy="no-referrer" loading="lazy" decoding="async" onError={volgende}
      onLoad={({currentTarget: img}) => {
        if (img.naturalWidth < 48 || img.naturalHeight < 24) volgende();
      }}/>}
  </span>;
}
