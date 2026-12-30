/** Keep a sticky task heading transparent without showing scrolling tasks beneath it. */
export function knipTakenOnderKop(kop:HTMLElement,section:HTMLElement){
  const bottom=kop.getBoundingClientRect().bottom;
  section.querySelectorAll<HTMLElement>(":scope > .atelier-todos,:scope > .atelier-rail-leeg").forEach(el=>{
    const r=el.getBoundingClientRect(),zoom=el.currentCSSZoom||r.width/el.offsetWidth||1,clip=Math.min(r.height,Math.max(0,bottom-r.top))/zoom;
    el.style.setProperty("--atelier-todo-clip",clip>0.5?`inset(${clip}px 0 0)`:"none");
  });
}
