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

/** Keep the research prefix left (with the paper's existing stable handwritten
 * margin), and center its subject only if the actual glyphs fit on one line. */
export function pasOnderzoekTitel(actie:HTMLElement,tekst:HTMLElement):HTMLElement|null {
 const prefix=tekst.querySelector<HTMLElement>(".gskin2-sticky-onderzoek-prefix"),topic=tekst.querySelector<HTMLElement>(".gskin2-sticky-onderzoek-topic");
 if(!prefix||!topic)return null;
 actie.classList.remove("is-een-regel","is-een-woord","is-een-woord-regel2");
 actie.style.setProperty("--actie-fit","1");
 actie.classList.add("is-onderzoek-topic-regel");
 const breedte=(e:HTMLElement)=>{const r=document.createRange();r.selectNodeContents(e);return r.getBoundingClientRect().width;};
 const prefixRuimte=prefix.getBoundingClientRect().width-(parseFloat(getComputedStyle(prefix).paddingLeft)||0)*(prefix.currentCSSZoom||1);
 const onderwerpRuimte=topic.getBoundingClientRect().width;
 const eenWoord=!/\s/u.test((topic.textContent??"").trim());
 let fit=Math.min(1,(prefixRuimte-1)/Math.max(1,breedte(prefix)));
 if(eenWoord)fit=Math.min(fit,(onderwerpRuimte-1)/Math.max(1,breedte(topic)));
 const meetOnderwerp=()=>{
  actie.classList.add("is-onderzoek-topic-regel");
  actie.classList.toggle("is-onderzoek-topic-regel",breedte(topic)<=topic.getBoundingClientRect().width+.25);
 };
 fit=Math.max(.3,fit);actie.style.setProperty("--actie-fit",fit.toFixed(4));meetOnderwerp();
 // A multi-word topic may wrap; at narrow paper sizes and enlarged font,
 // fit the actual combined block inside the existing paper/author footer.
 const noot=actie.closest<HTMLElement>(".gskin2-sticky-noot"),afzender=noot?.querySelector<HTMLElement>(".gskin2-sticky-afzender");
 if(noot){
  const stijl=getComputedStyle(noot),voet=afzender?getComputedStyle(afzender):null;
  const px=(v:string|undefined)=>parseFloat(v??"")||0;
  const hoogte=noot.clientHeight-px(stijl.paddingTop)-px(stijl.paddingBottom)-(afzender?.offsetHeight??0)-px(voet?.marginTop)-px(voet?.marginBottom)-(afzender?px(stijl.rowGap):0);
  for(let i=0;i<3&&hoogte>0&&actie.offsetHeight>hoogte+1&&fit>.3;i++){
   fit=Math.max(.3,fit*Math.min(.95,(hoogte-2)/actie.offsetHeight));
   actie.style.setProperty("--actie-fit",fit.toFixed(4));meetOnderwerp();
  }
 }
 return topic;
}
