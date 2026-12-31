"use client";

import {centreerPassendePostitTitel,pasOnderzoekTitel} from "@/lib/postit-title-fit";
import {uitgezochtOnderwerp} from "@/lib/focus-notitie-herinneringen";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {createPortal} from "react-dom";
import {motion,type MotionStyle} from "framer-motion";
import { action, createLibrary, defineAction, defineComponent, Renderer, useTriggerAction, type ActionPlan } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { DEFAULT_NOTITIE_FONT, notitieFontFamilie, type NotitieFont } from "@/lib/notitie-fonts";

export type FocusActie = {
  sleutel: string;
  fase: "moet" | "mag" | "week";
  soort: string;
  icoon: "factuur" | "mail" | "agenda" | "taak" | "notitie";
  titel: string;
  detail: string;
  bedrag: string;
  termijn: string;
  dringend: boolean;
  test: boolean;
  /** Alleen voor sortering van tijdelijke testitems; gaat niet naar OpenUI. */
  datum?: string;
  tijd?: string;
};

type ActieContextValue = {
  bron: (event: MouseEvent<HTMLElement>) => void;
  open: (sleutel: string) => void;
  sleepStart: (event: ReactPointerEvent<HTMLElement>) => void;
  magOpenen: () => boolean;
};

const ActieContext = createContext<ActieContextValue | null>(null);

const OpenActie = defineAction({
  name: "OpenActie",
  description: "Open de geselecteerde actie in het documentvenster",
  params: z.object({ sleutel: z.string() }),
});

const notitieSchema = z.object({
  sleutel: z.string(),
  nummer: z.number(),
  fase: z.string(),
  soort: z.string(),
  icoon: z.string(),
  titel: z.string(),
  detail: z.string(),
  bedrag: z.string(),
  termijn: z.string(),
  dringend: z.boolean(),
  test: z.boolean(),
  swashActie: z.number(),
  swashDeadline: z.number(),
  actie: action().optional(),
});

function hashVan(waarde: string): number {
  let hash = 2166136261;
  for (let i = 0; i < waarde.length; i++) {
    hash ^= waarde.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function plakStijl(sleutel: string, nummer: number, eerste: boolean): { transform: string; tint: string; zIndex: number } {
  const hash = hashVan(sleutel || String(nummer));
  const hoeken = [-2.4, 1.8, -1.2, 2.5, -1.9, 1.4, 2.8, -0.8];
  const index = (Math.max(1, nummer) - 1) % hoeken.length;
  const hoek = (eerste ? -1.8 : hoeken[index]) + ((hash % 7) - 3) * 0.18;
  return {
    transform: `rotate(${hoek.toFixed(2)}deg) scale(0.9)`,
    tint: `gskin2-sticky-tint-${hash % 5}`,
    zIndex: Math.max(1, 40 - Math.max(1, nummer)),
  };
}
function tekstKantel(sleutel: string, nummer: number): string {
  const basis = [-2.2, -4.7, -1.4, -5.9, -3.3, -6.4, -2.8, -4.0];
  const index = (Math.max(1, nummer) - 1) % basis.length;
  const extra = ((hashVan(sleutel + ":kantel") % 5) - 2) * 0.18;
  return `${(basis[index] + extra).toFixed(2)}deg`;
}

function actieKantel(sleutel: string, nummer: number): string {
  const basis = [-0.8, -7.8, -3.2, -9.0, -5.0, -8.6, -2.0, -6.4];
  const index = (Math.max(1, nummer) - 1) % basis.length;
  const extra = ((hashVan(sleutel + ":actiekantel") % 5) - 2) * 0.18;
  return `${(basis[index] + extra).toFixed(2)}deg`;
}

function actieMarge(sleutel: string, nummer: number): string {
  const basis = [4, 22, 10, 28, 14, 24, 7, 18];
  const index = (Math.max(1, nummer) - 1) % basis.length;
  const extra = ((hashVan(sleutel + ":marge") % 5) - 2) * 1.2;
  return `${Math.max(0, Math.round(basis[index] + extra))}px`;
}

function regel2Start(sleutel: string, nummer: number): string {
  // De tweede regel springt duidelijk in ten opzichte van de eerste: de
  // marge van de eerste regel plus een per notitie iets variërende inspringing.
  const basis = [32, 36, 28, 38, 34, 40, 30, 35];
  const index = (Math.max(1, nummer) - 1) % basis.length;
  const extra = ((hashVan(sleutel + ":regel2") % 5) - 2) * 1.4;
  const marge = parseFloat(actieMarge(sleutel, nummer)) || 0;
  return `${Math.round(marge + basis[index] + extra)}px`;
}

function actieMetBedrag(tekst: string): ReactNode {
  const patroon = /(?:€|EUR|USD|GBP|£|\$)\s*\d[\d.,]*/g;
  const delen: ReactNode[] = [];
  let vorige = 0;
  let teller = 0;
  for (const match of tekst.matchAll(patroon)) {
    const index = match.index ?? 0;
    if (index > vorige) delen.push(tekst.slice(vorige, index));
    const bedrag = match[0].replace(/^€\s+/, "€");
    const symbool = /^(?:€|EUR|USD|GBP|£|\$)/.exec(bedrag)?.[0] ?? "";
    const rest = bedrag.slice(symbool.length);
    delen.push(<span key={`bedrag-${teller++}`} className="gskin2-sticky-bedrag">
      {symbool}{rest ? <span className="gskin2-sticky-bedrag-getal">{rest}</span> : null}
    </span>);
    vorige = index + match[0].length;
  }
  if (!delen.length) return tekst;
  if (vorige < tekst.length) delen.push(tekst.slice(vorige));
  return delen;
}

function swashTeken(nummer: number): string {
  const waarde = Number.isFinite(nummer) ? nummer : 1;
  const index = ((Math.max(1, Math.round(waarde)) - 1) % 4 + 4) % 4;
  return String.fromCodePoint(0xe001 + index);
}

function termijnWeergave(termijn: string): string {
  return /^(vandaag|\d+ dag(?:en)? te laat)$/i.test(termijn.trim()) ? `${termijn}!` : termijn;
}
function gebruikActie(props: { sleutel: string; titel: string; actie?: unknown }) {
  const context = useContext(ActieContext);
  const trigger = useTriggerAction();
  const klik = (event: MouseEvent<HTMLElement>) => {
    if (context && !context.magOpenen()) return;
    context?.bron(event);
    if (props.actie) {
      void trigger(props.titel, undefined, props.actie as unknown as ActionPlan);
      return;
    }
    context?.open(props.sleutel);
  };
  const sleepStart = (event: ReactPointerEvent<HTMLElement>) => context?.sleepStart(event);
  return { klik, sleepStart };
}

const Postit = defineComponent({
  name: "Postit",
  description: "Een gele sticky note met één actie, de afzender en eventueel de termijn rechtsboven",
  props: notitieSchema,
  component: ({ props }) => {
    const { klik, sleepStart } = gebruikActie(props);
    const actieTekst = props.titel.trim().replace(/^waarschuwing$/i, "Waarschuwing!");
    const onderzoek = props.icoon === "notitie" ? uitgezochtOnderwerp(actieTekst) : null;
    const eerste = props.nummer === 1;
    const stijl = plakStijl(props.sleutel, props.nummer, eerste);
    const kantel = tekstKantel(props.sleutel, props.nummer);
    const actieKanteling = actieKantel(props.sleutel, props.nummer);
    const marge = actieMarge(props.sleutel, props.nummer);
    const regel2 = regel2Start(props.sleutel, props.nummer);
    return <div className={`gskin2-sticky-plek ${stijl.tint}${props.icoon === "notitie" ? " gskin2-sticky-notitie" : ""}${eerste ? " is-eerst" : ""}`}
      data-sleutel={props.sleutel} data-nummer={props.nummer} data-z={stijl.zIndex}
      style={{ transform: stijl.transform, zIndex: stijl.zIndex }}>
      <button type="button" className={`gskin2-sticky-noot${props.dringend ? " is-dringend" : ""}`} style={{ "--tekst-kantel": kantel, "--actie-kantel": actieKanteling, "--actie-marge": marge, "--regel2-start": regel2 } as CSSProperties} onClick={klik} onPointerDown={sleepStart}>
        {props.dringend && <span className="gskin2-sticky-nu">
          <span className="gskin2-sticky-nu-tekst">Nu</span>
        </span>}
        {props.termijn && <span className="gskin2-sticky-deadline">
          <span className="gskin2-sticky-deadline-tekst">{termijnWeergave(props.termijn)}</span>
          <span className="gskin2-sticky-swash gskin2-sticky-swash-deadline" aria-hidden="true">{swashTeken(props.swashDeadline)}</span>
        </span>}
        <span className={`gskin2-sticky-actie${onderzoek ? " is-onderzoek" : ""}`}>
          <span className="gskin2-sticky-actie-tekst">{onderzoek ? <><span className="gskin2-sticky-onderzoek-prefix">Uitgezocht:</span>{" "}<span className="gskin2-sticky-onderzoek-topic">{actieMetBedrag(onderzoek)}</span></> : actieMetBedrag(actieTekst)}</span>
          <span className="gskin2-sticky-swash gskin2-sticky-swash-actie" aria-hidden="true">{swashTeken(props.swashActie)}</span>
        </span>
        {props.detail && <span className="gskin2-sticky-afzender">{props.detail}</span>}
      </button>
    </div>;
  },
});

const Focusdashboard = defineComponent({
  name: "Focusdashboard",
  description: "Een prikbord met gele post-it-notities, belangrijkste linksboven",
  props: z.object({ notities: z.array(Postit.ref) }),
  component: ({ props, renderNode }) => <div className="gskin2-sticky-wall">{renderNode(props.notities)}</div>,
});

const bibliotheek = createLibrary({
  root: "Focusdashboard",
  components: [Focusdashboard, Postit],
  actions: [OpenActie],
});

function notitieArgumenten(item: FocusActie, nummer: number, swashActie: number, swashDeadline: number): string {
  const waarden = [
    item.sleutel,
    nummer,
    item.fase,
    item.soort,
    item.icoon,
    item.titel,
    item.detail,
    item.bedrag,
    item.termijn,
    item.dringend,
    item.test,
    swashActie,
    swashDeadline,
  ].map(waarde => JSON.stringify(waarde));
  return waarden.join(", ") + ", @OpenActie(" + JSON.stringify(item.sleutel) + ")";
}

function focusProgramma(items: FocusActie[]): string {
  if (!items.length) return "";
  // Kies per note een verschillend paar swashes; elke swash is voor zover
  // mogelijk nog niet op een andere note gebruikt.
  const paren: [number, number][] = [];
  for (let actie = 1; actie <= 4; actie++) {
    for (let deadline = 1; deadline <= 4; deadline++) {
      if (actie !== deadline) paren.push([actie, deadline]);
    }
  }
  const gebruikt = new Set<string>();
  const gebruiktActie = new Set<number>();
  const gebruiktDeadline = new Set<number>();
  const notities = items.map((item, index) => {
    const start = hashVan(item.sleutel + ":swash") % paren.length;
    const kandidaten = paren.map((_, stap) => paren[(start + stap) % paren.length]);
    const gekozen = kandidaten.find(([a, d]) => !gebruikt.has(`${a}-${d}`) && !gebruiktActie.has(a) && !gebruiktDeadline.has(d))
      ?? kandidaten.find(([a, d]) => !gebruiktActie.has(a))
      ?? kandidaten.find(([a, d]) => !gebruikt.has(`${a}-${d}`))
      ?? kandidaten[0];
    gebruikt.add(`${gekozen[0]}-${gekozen[1]}`);
    gebruiktActie.add(gekozen[0]);
    gebruiktDeadline.add(gekozen[1]);
    return "Postit(" + notitieArgumenten(item, index + 1, gekozen[0], gekozen[1]) + ")";
  });
  return "root = Focusdashboard([" + notities.join(", ") + "])";
}

type PostitPositie = { x: number; y: number };
function leesPostitPlekken(opslagSleutel: string): Record<string, PostitPositie> {
  try {
    const ruw = JSON.parse(localStorage.getItem(`${opslagSleutel}:v1`) ?? "{}") as unknown;
    if (!ruw || typeof ruw !== "object" || Array.isArray(ruw)) return {};
    const uit: Record<string, PostitPositie> = {};
    for (const [sleutel, waarde] of Object.entries(ruw as Record<string, unknown>)) {
      if (!waarde || typeof waarde !== "object") continue;
      const { x, y } = waarde as { x?: unknown; y?: unknown };
      if (typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y)) uit[sleutel] = { x, y };
    }
    return uit;
  } catch { return {}; }
}
function schrijfPostitPlekken(opslagSleutel: string, plekken: Record<string, PostitPositie>) {
  try { localStorage.setItem(`${opslagSleutel}:v1`, JSON.stringify(plekken)); } catch {}
}

/** Alleen bij precies twee regels: heeft de tweede regel één woord? */
function tweedeRegelEenWoord(tekst: HTMLElement, rechthoeken: DOMRect[]): boolean {
  const lijnen: { top: number; bottom: number; midden: number }[] = [];
  for (const rect of rechthoeken) {
    const midden = rect.top + rect.height / 2;
    const lijn = lijnen.find(item => Math.abs(item.midden - midden) < Math.max(2, rect.height * 0.35));
    if (lijn) {
      lijn.top = Math.min(lijn.top, rect.top);
      lijn.bottom = Math.max(lijn.bottom, rect.bottom);
      lijn.midden = (lijn.top + lijn.bottom) / 2;
    } else {
      lijnen.push({ top: rect.top, bottom: rect.bottom, midden });
    }
  }
  if (lijnen.length !== 2) return false;
  lijnen.sort((a, b) => a.top - b.top);
  const nodes: { node: Text; start: number; end: number }[] = [];
  const walker = document.createTreeWalker(tekst, NodeFilter.SHOW_TEXT);
  let totaal = "";
  let huidig = walker.nextNode();
  while (huidig) {
    const node = huidig as Text;
    const waarde = node.nodeValue ?? "";
    nodes.push({ node, start: totaal.length, end: totaal.length + waarde.length });
    totaal += waarde;
    huidig = walker.nextNode();
  }
  const knoopBij = (index: number) => {
    for (const item of nodes) {
      if (index >= item.start && index < item.end) {
        return { node: item.node, offset: index - item.start };
      }
    }
    return null;
  };
  let woorden = 0;
  for (const match of totaal.matchAll(/\S+/g)) {
    const start = match.index ?? 0;
    const a = knoopBij(start);
    const b = knoopBij(start + match[0].length - 1);
    if (!a || !b) continue;
    const bereik = document.createRange();
    bereik.setStart(a.node, a.offset);
    bereik.setEnd(b.node, b.offset + 1);
    const rect = Array.from(bereik.getClientRects()).find(item => item.width > 0.5 && item.height > 0.5);
    if (!rect) continue;
    const midden = rect.top + rect.height / 2;
    if (Math.abs(lijnen[1].midden - midden) < Math.max(2, rect.height * 0.4)) woorden++;
  }
  return woorden === 1;
}

/** Zet de actie-swash als onderstreping precies onder de laatste tekstregel. */
function plaatsActieSwashes(houder: HTMLElement) {
  const acties = Array.from(houder.querySelectorAll<HTMLElement>(".gskin2-sticky-actie"));
  const deadlines = Array.from(houder.querySelectorAll<HTMLElement>(".gskin2-sticky-deadline"));
  if (!acties.length && !deadlines.length) return;
  const plekken = Array.from(new Set(
    [...acties, ...deadlines]
      .map(element => element.closest<HTMLElement>(".gskin2-sticky-plek"))
      .filter((plek): plek is HTMLElement => Boolean(plek)),
  ));
  const bewaard: Array<{ element: HTMLElement; transform: string }> = [];
  const zetTransform = (element: HTMLElement, waarde: string) => {
    bewaard.push({ element, transform: element.style.transform });
    element.style.transform = waarde;
  };
  for (const plek of plekken) zetTransform(plek, "none");
  for (const actie of acties) zetTransform(actie, "none");
  for (const deadline of deadlines) zetTransform(deadline, "none");
  try {
    for (const actie of acties) {
      const tekst = actie.querySelector<HTMLElement>(".gskin2-sticky-actie-tekst");
      const swash = actie.querySelector<HTMLElement>(".gskin2-sticky-swash-actie");
      if (!tekst || !swash) continue;
      const topic = actie.classList.contains("is-onderzoek") ? pasOnderzoekTitel(actie,tekst) : null;
      const enkelWoord = !topic && !/\s/.test((tekst.textContent ?? "").trim());
      actie.classList.toggle("is-een-woord", enkelWoord);
      if(!topic)actie.style.setProperty("--actie-fit", "1");
      let eenRegel=topic ? false : centreerPassendePostitTitel(actie,tekst);
      if (enkelWoord&&!eenRegel) {
        const noot = actie.closest<HTMLElement>(".gskin2-sticky-noot");
        const woordBereik = document.createRange();
        woordBereik.selectNodeContents(tekst);
        const woord = Array.from(woordBereik.getClientRects()).find(rect => rect.width > 0.5 && rect.height > 0.5);
        if (noot && woord) {
          const nootStijl = getComputedStyle(noot);
          const nootRect = noot.getBoundingClientRect();
          const rechts = nootRect.right - (parseFloat(nootStijl.paddingRight) || 0);
          const beschikbaar = Math.max(1, rechts - woord.left);
          const fit = Math.min(1, (beschikbaar - 1) / Math.max(1, woord.width));
          actie.style.setProperty("--actie-fit", Math.max(0.3, fit).toFixed(4));
        }
      }
      if(enkelWoord&&!eenRegel)eenRegel=centreerPassendePostitTitel(actie,tekst);
      const bereik = document.createRange();
      bereik.selectNodeContents(topic??tekst);
      let rechthoeken = Array.from(bereik.getClientRects()).filter(rect => rect.width > 0.5 && rect.height > 0.5);
      if (!rechthoeken.length) continue;
      const eenWoord = !topic&&!eenRegel&&tweedeRegelEenWoord(tekst, rechthoeken);
      if (eenWoord !== actie.classList.contains("is-een-woord-regel2")) {
        actie.classList.toggle("is-een-woord-regel2", eenWoord);
        bereik.selectNodeContents(topic??tekst);
        rechthoeken = Array.from(bereik.getClientRects()).filter(rect => rect.width > 0.5 && rect.height > 0.5);
      }
      const laatsteMidden = Math.max(...rechthoeken.map(rect => rect.top + rect.height / 2));
      const laatste = rechthoeken.filter(rect => Math.abs(rect.top + rect.height / 2 - laatsteMidden) < 2);
      const links = Math.min(...laatste.map(rect => rect.left));
      const rechts = Math.max(...laatste.map(rect => rect.right));
      const onder = Math.max(...laatste.map(rect => rect.bottom));
      const actieRect = actie.getBoundingClientRect();
      const fontGrootte = parseFloat(getComputedStyle(swash).fontSize) || 100;
      const schaalX = Math.max(0.05, (rechts - links) / (1.47 * fontGrootte));
      swash.style.setProperty("--swash-x", `${(links - actieRect.left).toFixed(2)}px`);
      swash.style.setProperty("--swash-y", `${(onder - actieRect.top).toFixed(2)}px`);
      swash.style.setProperty("--swash-sx", schaalX.toFixed(4));
    }
    for (const deadline of deadlines) {
      const tekst = deadline.querySelector<HTMLElement>(".gskin2-sticky-deadline-tekst");
      const swash = deadline.querySelector<HTMLElement>(".gskin2-sticky-swash-deadline");
      if (!tekst || !swash) continue;
      const bereik = document.createRange();
      bereik.selectNodeContents(tekst);
      const rechthoeken = Array.from(bereik.getClientRects()).filter(rect => rect.width > 0.5 && rect.height > 0.5);
      if (!rechthoeken.length) continue;
      const links = Math.min(...rechthoeken.map(rect => rect.left));
      const rechts = Math.max(...rechthoeken.map(rect => rect.right));
      const breedte = Math.max(1, rechts - links);
      const fontGrootte = parseFloat(getComputedStyle(swash).fontSize) || 34;
      swash.style.width = `${breedte.toFixed(2)}px`;
      swash.style.setProperty("--swash-sx", Math.max(0.05, breedte / (1.47 * fontGrootte)).toFixed(4));
    }
  } finally {
    for (const { element, transform } of bewaard.reverse()) element.style.transform = transform;
  }
}

export function GskinFocusdashboard({ items, onOpen, geblokkeerd = false, portalStijl, afgedekt=false, privacyVerborgen=false, opslagSleutel = "gskin2-postit-plak", notitieFont = DEFAULT_NOTITIE_FONT, notitieTekstgrootte = 100 }: {
  items: FocusActie[];
  onOpen: (sleutel: string, event: MouseEvent<HTMLElement> | null) => void;
  geblokkeerd?: boolean;
  portalStijl?:MotionStyle;
  afgedekt?:boolean;
  privacyVerborgen?:boolean;
  opslagSleutel?: string;
  notitieFont?: NotitieFont;
  notitieTekstgrootte?: number;
}) {
  const response = useMemo(() => focusProgramma(items), [items]);
  const bron = useRef<MouseEvent<HTMLElement> | null>(null);
  const houderRef = useRef<HTMLDivElement | null>(null);
  const ankerRef=useRef<HTMLDivElement|null>(null),portalRef=useRef<HTMLDivElement|null>(null);
  const [portalHost,zetPortalHost]=useState<HTMLElement|null>(null),[portalGecontroleerd,zetPortalGecontroleerd]=useState(false);
  useLayoutEffect(()=>{zetPortalHost(ankerRef.current?.closest<HTMLElement>("#app-inhoud.gskin2-dashboard")??null);zetPortalGecontroleerd(true);},[]);
  // Retain a layout-only anchor in the old board. The actual, unique paper
  // DOM lives in a dashboard-level fixed layer, including its original zoom.
  useLayoutEffect(()=>{
    const anker=ankerRef.current,portal=portalRef.current;if(!anker||!portal||!portalHost)return;
    const kader=anker.closest<HTMLElement>(".gskin2-daginhoud");let frame=0;
    const plaats=()=>{frame=0;const r=anker.getBoundingClientRect(),breedte=anker.clientWidth;const schaal=breedte?r.width/breedte:0;if(!breedte||!Number.isFinite(schaal)||schaal<=0)return;
      Object.assign(portal.style,{left:`${r.left}px`,top:`${r.top}px`,width:`${breedte}px`});portal.style.setProperty("--postit-portal-zoom",String(schaal));portal.dataset.geplaatst="true";};
    const plan=()=>{if(!frame)frame=requestAnimationFrame(plaats);};const ro=new ResizeObserver(plan);ro.observe(anker);if(kader)ro.observe(kader);
    const mo=new MutationObserver(plan);mo.observe(document.documentElement,{attributes:true,attributeFilter:["style","class"]});
    window.addEventListener("resize",plan);window.addEventListener("scroll",plan,{capture:true,passive:true});plaats();
    return()=>{if(frame)cancelAnimationFrame(frame);ro.disconnect();mo.disconnect();window.removeEventListener("resize",plan);window.removeEventListener("scroll",plan,true);};
  },[portalHost]);
  const autoPlekkenRef = useRef<{ sleutel: string; plekken: Record<string, PostitPositie> }>({ sleutel: "", plekken: {} });
  const maatRef = useRef({ breedte: 0, hoogte: 0, nootBreedte: 0, nootHoogte: 0, linksOpen: true, zoom:1,minY:0,maxY:0 });
  const handmatigRef = useRef<Record<string, PostitPositie>>({});
  const opslagSleutelRef = useRef<string | null>(null);
  if (opslagSleutelRef.current !== opslagSleutel) {
    opslagSleutelRef.current = opslagSleutel;
    handmatigRef.current = leesPostitPlekken(opslagSleutel);
    autoPlekkenRef.current = { sleutel: "", plekken: {} };
  }
  const sleepRef = useRef<{ sleutel: string; plek: HTMLElement; stop: () => void } | null>(null);
  const stopSleepRef = useRef<(() => void) | null>(null);
  const netGedraagd = useRef(false);
  const geblokkeerdRef=useRef(geblokkeerd||privacyVerborgen);geblokkeerdRef.current=geblokkeerd||privacyVerborgen;
  useLayoutEffect(()=>{if(geblokkeerd||privacyVerborgen)stopSleepRef.current?.();},[geblokkeerd,privacyVerborgen]);
  const magOpenen = () => !geblokkeerdRef.current&&!netGedraagd.current;
  const sleepStart = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0||geblokkeerdRef.current) return;
    const noot = event.currentTarget;
    const plek = noot.closest<HTMLElement>(".gskin2-sticky-plek");
    const { breedte, hoogte, nootBreedte, linksOpen, zoom, minY, maxY } = maatRef.current;
    if (!plek || !breedte || !hoogte) return;
    stopSleepRef.current?.();
    netGedraagd.current = false;
    const sleutel = plek.dataset.sleutel ?? "";
    const startX = event.clientX;
    const startY = event.clientY;
    const startLinks = parseFloat(plek.style.left) || 0;
    const startBoven = parseFloat(plek.style.top) || 0;
    const basisZ = plek.dataset.z ?? plek.style.zIndex;
    let gesleept = false;
    const stop = () => {
      window.removeEventListener("pointermove", beweeg);
      window.removeEventListener("pointerup", eindig);
      window.removeEventListener("pointercancel", eindig);
      stopSleepRef.current = null;
      if (sleepRef.current?.plek === plek) sleepRef.current = null;
      plek.classList.remove("is-slepend");
      if(gesleept){plek.style.left=`${startLinks}px`;plek.style.top=`${startBoven}px`;}
      plek.style.zIndex = basisZ;
      try { document.body.style.userSelect = ""; } catch {}
    };
    const beweeg = (e: PointerEvent) => {
      if(geblokkeerdRef.current){stop();return;}
      const dx = (e.clientX - startX)/zoom;
      const dy = (e.clientY - startY)/zoom;
      if (!gesleept && Math.hypot(dx, dy)*zoom < 4) return;
      if (!gesleept) {
        gesleept = true;
        netGedraagd.current = true;
        plek.classList.add("is-slepend");
        plek.style.zIndex = "1000";
        try { document.body.style.userSelect = "none"; } catch {}
        sleepRef.current = { sleutel, plek, stop };
      }
      e.preventDefault();
      const minX = -nootBreedte * (linksOpen ? 1.35 : 0.65);
      const x = Math.min(Math.max(startLinks + dx, minX), Math.max(minX, breedte + nootBreedte * 0.35));
      const y = Math.min(Math.max(startBoven + dy, minY), maxY);
      plek.style.left = `${Math.round(x * 10) / 10}px`;
      plek.style.top = `${Math.round(y * 10) / 10}px`;
    };
    const eindig = () => {
      window.removeEventListener("pointermove", beweeg);
      window.removeEventListener("pointerup", eindig);
      window.removeEventListener("pointercancel", eindig);
      stopSleepRef.current = null;
      if (sleepRef.current?.plek === plek) sleepRef.current = null;
      if (!gesleept) return;
      const x = parseFloat(plek.style.left) || 0;
      const y = parseFloat(plek.style.top) || 0;
      handmatigRef.current[sleutel] = { x: breedte ? x / breedte : 0, y: hoogte ? y / hoogte : 0 };
      schrijfPostitPlekken(opslagSleutelRef.current ?? opslagSleutel, handmatigRef.current);
      plek.classList.remove("is-slepend");
      plek.classList.add("is-handmatig");
      plek.style.zIndex = basisZ;
      try { document.body.style.userSelect = ""; } catch {}
      netGedraagd.current = true;
    };
    stopSleepRef.current = stop;
    window.addEventListener("pointermove", beweeg, { passive: false });
    window.addEventListener("pointerup", eindig);
    window.addEventListener("pointercancel", eindig);
  };
  const context = useMemo<ActieContextValue>(() => ({
    bron: event => { bron.current = event; },
    open: sleutel => {
      const event = bron.current;
      bron.current = null;
      if(!geblokkeerdRef.current)onOpen(sleutel, event);
    },
    sleepStart,
    magOpenen,
  }), [onOpen]);

  useLayoutEffect(() => {
    const houder = houderRef.current;
    if (!houder) return;
    let actief = true;
    let wand: HTMLElement | null = null;
    const kader = ankerRef.current?.closest<HTMLElement>(".gskin2-daginhoud")??houder.closest<HTMLElement>(".gskin2-daginhoud");
    const handmatig = handmatigRef.current;
    const autoSleutel = items.map(item => item.sleutel).join("|");
    let laatsteMaat = "";
    let breedte = 0;
    let hoogte = 0;
    let nootBreedte = 0;
    let nootHoogte = 0;
    let linksOpen = true;

    const pasPositiesToe = () => {
      if (!actief) return;
      wand = houder.querySelector<HTMLElement>(".gskin2-sticky-wall");
      if (!wand) return;
      const noten = Array.from(wand.querySelectorAll<HTMLElement>(".gskin2-sticky-noot"));
      const plekken = noten.map(noot => noot.closest<HTMLElement>(".gskin2-sticky-plek")).filter((plek): plek is HTMLElement => Boolean(plek));
      const nieuweBreedte = wand.clientWidth;
      if (!plekken.length || nieuweBreedte < 80) return;
      const rand = 10;
      const doelBreedte = Math.max(140, Math.min(330, Math.floor((nieuweBreedte - 2 * rand - 24) / 2)));
      nootBreedte = Math.min(doelBreedte, Math.max(140, nieuweBreedte - 2 * rand));
      breedte = nieuweBreedte;
      // De kaart/post-it-wand beslaat permanent dezelfde gridtracks.
      linksOpen = false;
      wand.style.setProperty("--noot-breedte", `${nootBreedte}px`);
      // Vaste verhouding: de hoogte volgt de breedte, en de actietekst schaalt
      // mee als de kaart smaller wordt dan het normale desktopformaat.
      const BASIS_BREEDTE = 263;
      const VERHOUDING = 1.18;
      nootHoogte = Math.round(nootBreedte * VERHOUDING);
      wand.style.setProperty("--noot-hoogte", `${nootHoogte}px`);
      wand.style.setProperty("--noot-schaal", `${Math.min(1, nootBreedte / BASIS_BREEDTE)}`);
      plaatsActieSwashes(houder);

      let beschikbaar = 480;
      const anker=ankerRef.current;const wandRect=wand.getBoundingClientRect();
      const zoom=anker?.clientWidth?(anker.getBoundingClientRect().width/anker.clientWidth||1):(wandRect.width/nieuweBreedte||1);
      if (kader) {
        const kaderRect = kader.getBoundingClientRect();
        const bovenInKader = (wandRect.top - kaderRect.top)/zoom + kader.scrollTop;
        beschikbaar = Math.max(220, kader.clientHeight - bovenInKader - 12);
      }
      hoogte = Math.max(nootHoogte + 2 * rand, beschikbaar);
      wand.style.height = `${hoogte}px`;
      if(portalHost&&anker&&anker.style.height!==`${hoogte}px`)anker.style.height=`${hoogte}px`;
      const heroOnder=portalHost?.querySelector(".atelier-hero")?.getBoundingClientRect().bottom??0;
      const minY=portalHost?Math.max(-nootHoogte*.65,(heroOnder-wandRect.top)/zoom):-nootHoogte*.65;
      const maxY=Math.max(minY,portalHost?Math.min(hoogte-nootHoogte*.35,(innerHeight-wandRect.top)/zoom-nootHoogte):hoogte-nootHoogte*.35);

      if (autoPlekkenRef.current.sleutel !== autoSleutel) {
        const vorige = autoPlekkenRef.current.plekken;
        const nieuw: Record<string, PostitPositie> = {};
        const yMin = rand;
        const yMax = Math.max(rand, hoogte - nootHoogte - rand);
        const spanY = yMax - yMin;
        const spanX = Math.max(0, breedte - nootBreedte - 2 * rand);
        // Nieuwe notities landen in de bovenste helft van de vrije verticale
        // ruimte. Ze mogen over bestaande notities heen vallen: een leeg
        // plekje zoeken duwt ze onnodig naar beneden. Bestaande automatische
        // plekken blijven staan.
        const bovensteBand = Math.max(0, spanY * 0.5);
        plekken.forEach((plek, index) => {
          const sleutel = plek.dataset.sleutel ?? String(index);
          if (vorige[sleutel]) {
            nieuw[sleutel] = vorige[sleutel];
            return;
          }
          const x = rand + Math.random() * spanX;
          const y = yMin + Math.random() * bovensteBand;
          nieuw[sleutel] = { x: x / breedte, y: y / hoogte };
        });
        autoPlekkenRef.current = { sleutel: autoSleutel, plekken: nieuw };
      }

      const auto = autoPlekkenRef.current.plekken;
      // Prioriteit bepaalt altijd de stapelvolgorde: een nieuwe, belangrijkere
      // kaart mag ook bovenop een handmatig versleepte kaart liggen.
      const stapel = new Map(items.map((item, index) => [item.sleutel, Math.max(1, 50 - index)]));
      maatRef.current = { breedte, hoogte, nootBreedte, nootHoogte, linksOpen, zoom,minY,maxY };
      const sleep = sleepRef.current;
      plekken.forEach((plek, index) => {
        if (sleep?.plek === plek) return;
        const sleutel = plek.dataset.sleutel ?? String(index);
        const nummer = Math.max(1, Number(plek.dataset.nummer) || index + 1);
        const hand = handmatig[sleutel];
        const positie = hand ?? auto[sleutel];
        if (!positie) return;
        let x = positie.x * breedte;
        let y = positie.y * hoogte;
        if (hand) {
          // Met de linkerkolom open (gepind) mag een notitie verder naar links
          // over die kolom liggen.
          const minX = -nootBreedte * (linksOpen ? 1.35 : 0.65);
          x = Math.min(Math.max(x, minX), Math.max(minX, breedte + nootBreedte * 0.35));
          y = Math.min(Math.max(y, minY), maxY);
        } else {
          x = Math.min(Math.max(x, rand), Math.max(rand, breedte - nootBreedte - rand));
          y = Math.min(Math.max(y, rand), Math.max(rand, hoogte - nootHoogte - rand));
        }
        plek.style.left = `${Math.round(x * 10) / 10}px`;
        plek.style.top = `${Math.round(y * 10) / 10}px`;
        plek.classList.toggle("is-handmatig", Boolean(hand));
        const z = stapel.get(sleutel) ?? Math.max(1, 40 - nummer);
        plek.dataset.z = String(z);
        plek.style.zIndex = String(z);
      });
      laatsteMaat = `${kader?.clientWidth ?? 0}:${kader?.clientHeight ?? 0}:${houder.clientWidth}`;
    };

    pasPositiesToe();

    const ro = new ResizeObserver(() => {
      const maat = `${kader?.clientWidth ?? 0}:${kader?.clientHeight ?? 0}:${houder.clientWidth}`;
      if (maat === laatsteMaat) return;
      pasPositiesToe();
    });
    ro.observe(houder);
    if (kader) ro.observe(kader);
    const bijResize = () => pasPositiesToe();
    window.addEventListener("resize", bijResize);
    document.fonts?.ready.then(() => pasPositiesToe()).catch(() => {});

    return () => {
      actief = false;
      ro.disconnect();
      window.removeEventListener("resize", bijResize);
    };
  }, [response, opslagSleutel, items, notitieFont, notitieTekstgrootte,portalHost,portalGecontroleerd]);

  useEffect(() => () => {
    stopSleepRef.current?.();
    stopSleepRef.current = null;
  }, []);

  if (!items.length) return null;
  const wand=<ActieContext.Provider value={context}>
    <div ref={houderRef} className="gskin2-sticky-houder"
      style={{
        "--notitie-font": notitieFontFamilie(notitieFont),
        "--notitie-zoom": String(Math.min(150, Math.max(80, notitieTekstgrootte || 100)) / 100),
      } as CSSProperties}>
      <Renderer
        library={bibliotheek}
        response={response}
        isStreaming={false}
        onAction={event => {
          if (event.type === "OpenActie") {
            const sleutel = (event.params as { sleutel?: unknown } | undefined)?.sleutel;
            if (typeof sleutel === "string") context.open(sleutel);
          }
        }}
      />
    </div>
  </ActieContext.Provider>;
  return <><div ref={ankerRef} className="focus-postit-anker">{portalGecontroleerd&&!portalHost?wand:null}</div>{portalHost&&createPortal(<motion.div ref={portalRef} className="focus-postit-portal" data-bord-diepte={geblokkeerd} data-kaart-afgedekt={afgedekt} data-postit-privacy={privacyVerborgen} style={portalStijl} inert={geblokkeerd||privacyVerborgen} aria-hidden={geblokkeerd||privacyVerborgen||undefined}>{wand}</motion.div>,portalHost)}</>;
}
