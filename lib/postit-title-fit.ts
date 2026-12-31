/** Measure actual rendered glyphs, including nested amount spans, rather than
 * character count or guessed font metrics. Caller temporarily removes the
 * paper/text transforms; viewport zoom affects both measurements equally. */
export function centreerPassendePostitTitel(actie:HTMLElement,tekst:HTMLElement):boolean {
  actie.classList.add("is-een-regel");
  const bereik=document.createRange();bereik.selectNodeContents(tekst);
  const breedte=bereik.getBoundingClientRect().width;
  const ruimte=actie.getBoundingClientRect().width;
  const past=breedte>0.5&&ruimte>0.5&&breedte<=ruimte+0.25;
  actie.classList.toggle("is-een-regel",past);
  return past;
}
