"use client";

import { useEffect, useState } from "react";
import { createLibrary, Renderer } from "@openuidev/react-lang";
import { call, contentComponents } from "./AtelierContent";

const documentBibliotheek = createLibrary({root:"Inhoud",components:contentComponents});

function documentBlokken(html: string) {
  const fragment = document.createElement("template");
  fragment.innerHTML = html;
  for (const afbeelding of fragment.content.querySelectorAll("img")) {
    if (!/^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(afbeelding.getAttribute("src") ?? "")) afbeelding.remove();
  }
  for (const link of fragment.content.querySelectorAll("a[href]")) {
    const anchor = link as HTMLAnchorElement;
    if (/^https?:\/\//i.test(anchor.getAttribute("href") ?? "")) {
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
    }
  }
  return Array.from(fragment.content.children).flatMap(element => {
    const tekst = element.textContent?.trim() ?? "";
    if (!tekst && !element.matches("img") && !element.querySelector("img")) return [];
    // Word-documenten gebruiken soms vetgedrukte alinea's als tussenkop.
    if (element.matches("p") && tekst.length <= 88 && element.children.length === 1 &&
      element.firstElementChild?.matches("strong,b") && tekst === element.firstElementChild.textContent?.trim()) {
      return [call("Tussenkop",tekst)];
    }
    return [call("Html",element.outerHTML)];
  });
}

export function DocxPreview({ url }: { url: string }) {
  const [blokken, zetBlokken] = useState<string[]>();
  const [fout, meld] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function lees() {
      const antwoord = await fetch(url,{signal:controller.signal});
      if (!antwoord.ok) throw Error();
      const bestand = await antwoord.arrayBuffer();
      if (bestand.byteLength > 20 * 1024 * 1024) throw Error();
      const [{default:mammoth},{default:purify}] = await Promise.all([import("mammoth"),import("dompurify")]);
      if (controller.signal.aborted) return;
      const conversie = await mammoth.convertToHtml({arrayBuffer:bestand},{
        includeEmbeddedStyleMap:false,
        styleMap:["p[style-name='Title'] => h1:fresh","p[style-name='Titel'] => h1:fresh"],
      });
      if (!controller.signal.aborted) zetBlokken(documentBlokken(purify.sanitize(conversie.value,{
        USE_PROFILES:{html:true}, FORBID_TAGS:["form","iframe","object","embed"], FORBID_ATTR:["style","srcset"],
      })));
    }
    void lees().catch(()=>{if(!controller.signal.aborted) meld(true);});
    return ()=>controller.abort();
  },[url]);

  if (fout) return <p role="status">Dit Word-document kon niet worden weergegeven. Je kunt het downloaden.</p>;
  if (blokken === undefined) return <p role="status">Word-document laden…</p>;
  if (!blokken.length) return <p>Dit document bevat geen zichtbare inhoud.</p>;
  return <article className="atelier-docx-preview">
    <Renderer library={documentBibliotheek} response={"root = Inhoud(["+blokken.join(", ")+"])"} isStreaming={false} />
  </article>;
}
