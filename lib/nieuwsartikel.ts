import {randElementen,randKlasse,bijzaak,eindeTekst} from "./leesmodus";
import { parse } from "node-html-parser";

export type NieuwsBlok = { kop:boolean; tekst:string };
export function artikelTekst(html:string) {
  const doc = parse(html,{comment:false});
  const artikel = doc.querySelector("article#article-content, article, [itemprop=articleBody]") ?? doc.querySelector("main");
  if (!artikel) return [];
  const vrij = /"isAccessibleForFree"\s*:\s*"?true/i.test(html);
  if (/"isAccessibleForFree"\s*:\s*"?false/i.test(html) ||
      (!vrij && artikel.querySelector(".paywall, [data-paywall], [class*=premium-wall]"))) return [];
  artikel.querySelectorAll(randElementen+",article").forEach(n=>n.remove());
  // Ook in de artikelcontainer plaatsen uitgevers widgets tussen de alinea's.
  const body = artikel.querySelector("[itemprop=articleBody],.entry-content,.article-body,.post-content,.entry.clearfix") ?? artikel;
  body.querySelectorAll("[class],[id]").forEach(n=>{
    if (randKlasse.test(n.classNames+" "+n.id)) n.remove();
  });
  const blokken:NieuwsBlok[]=[];
  const gezien=new Set<string>();
  for (const n of body.querySelectorAll("p,h2,h3,h4,blockquote,li,[data-test-id=header-intro]")) {
    if (n.querySelector("p,h2,h3,h4,li") || /display\s*:\s*none/i.test(n.getAttribute("style") ?? "")) continue;
    const tekst=n.text.replace(/\s+/g," ").trim();
    if (!tekst || gezien.has(tekst) || bijzaak(tekst)) continue;
    if (eindeTekst.test(tekst) && blokken.length) break;
    // Zelfstandige links en rijtjes verwijzingen zijn navigatie. Houd gelinkte
    // woorden in lopende tekst leesbaar, zonder de link over te nemen.
    const links=n.querySelectorAll("a[href]");
    const lengte=links.reduce((t,l)=>t+l.text.trim().length,0);
    if (links.length && lengte>=tekst.length*.9 && (links.length>1 || tekst.length<160)) continue;
    gezien.add(tekst);
    blokken.push({kop:/^H[234]$/.test(n.tagName),tekst});
  }
  while(blokken.at(-1)?.kop) blokken.pop();
  return blokken;
}
