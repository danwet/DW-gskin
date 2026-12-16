"use client";

import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { createLibrary, defineComponent, Renderer } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { CalendarDays, CheckSquare, FileText, ListTodo, Mail } from "lucide-react";

export type WeekstroomItem = {
  sleutel: string;
  fase: "moet" | "mag" | "week";
  soort: string;
  icoon: "factuur" | "mail" | "agenda" | "taak";
  titel: string;
  detail: string;
  bedrag: string;
  termijn: string;
  dringend: boolean;
  test: boolean;
  koppelbaar: boolean;
  /** Alleen voor sortering van tijdelijke testitems; gaat niet naar OpenUI. */
  datum?: string;
  tijd?: string;
};

type StroomContextValue = {
  open: (sleutel: string, event: MouseEvent<HTMLElement>) => void;
};

type Positie = { left: number; top: number; width: number; rotate: number };

const StroomContext = createContext<StroomContextValue | null>(null);
const StroomLayoutContext = createContext<Map<string, Positie>>(new Map());

const ICONEN = {
  factuur: FileText,
  mail: Mail,
  agenda: CalendarDays,
  taak: CheckSquare,
} as const;

type Pijl = { d: string; kop: string };
type Rechthoek = { left: number; top: number; right: number; bottom: number; width: number; height: number };

const rond = (n: number) => Math.round(n * 10) / 10;

function hashSleutel(waarde: string): number {
  let hash = 2166136261;
  for (let i = 0; i < waarde.length; i++) {
    hash ^= waarde.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function maakPijl(prev: Rechthoek, next: Rechthoek): Pijl {
  let start: { x: number; y: number };
  let eind: { x: number; y: number };
  let c1: { x: number; y: number };
  let c2: { x: number; y: number };

  if (next.top >= prev.bottom - 4) {
    const nextMidden = next.left + next.width / 2;
    const eindX = Math.min(prev.right - 18, Math.max(prev.left + 18, nextMidden));
    start = { x: nextMidden, y: next.top - 1 };
    eind = { x: eindX, y: prev.bottom + 1 };
    const afstand = Math.max(1, start.y - eind.y);
    const bocht = Math.max(18, Math.min(54, afstand * 0.48));
    c1 = { x: start.x, y: start.y - bocht };
    c2 = { x: eind.x, y: eind.y + bocht };
  } else if (next.left >= prev.right - 4) {
    start = { x: next.left - 1, y: next.top + next.height * 0.68 };
    eind = { x: prev.right + 1, y: prev.top + prev.height * 0.34 };
    const tussen = Math.max(1, start.x - eind.x);
    const bocht = Math.min(22, tussen * 0.5);
    c1 = { x: start.x - bocht, y: start.y - Math.min(34, next.height * 0.28) };
    c2 = { x: eind.x + bocht, y: eind.y + Math.min(28, prev.height * 0.22) };
  } else {
    start = { x: next.right + 1, y: next.top + next.height * 0.68 };
    eind = { x: prev.left - 1, y: prev.top + prev.height * 0.34 };
    const tussen = Math.max(1, eind.x - start.x);
    const bocht = Math.min(22, tussen * 0.5);
    c1 = { x: start.x + bocht, y: start.y - Math.min(34, next.height * 0.28) };
    c2 = { x: eind.x - bocht, y: eind.y + Math.min(28, prev.height * 0.22) };
  }

  const dx = eind.x - c2.x;
  const dy = eind.y - c2.y;
  const lengte = Math.hypot(dx, dy) || 1;
  const ux = dx / lengte;
  const uy = dy / lengte;
  const px = -uy;
  const py = ux;
  const kopPunt1 = { x: eind.x - ux * 9 + px * 4.4, y: eind.y - uy * 9 + py * 4.4 };
  const kopPunt2 = { x: eind.x - ux * 9 - px * 4.4, y: eind.y - uy * 9 - py * 4.4 };

  return {
    d: `M ${rond(start.x)} ${rond(start.y)} C ${rond(c1.x)} ${rond(c1.y)}, ${rond(c2.x)} ${rond(c2.y)}, ${rond(eind.x)} ${rond(eind.y)}`,
    kop: `${rond(eind.x)},${rond(eind.y)} ${rond(kopPunt1.x)},${rond(kopPunt1.y)} ${rond(kopPunt2.x)},${rond(kopPunt2.y)}`,
  };
}

const Stap = defineComponent({
  name: "Stroomstap",
  description: "Eén kaart in de weekstroom",
  props: z.object({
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
    koppelbaar: z.boolean(),
  }),
  component: ({ props }) => {
    const context = useContext(StroomContext);
    const posities = useContext(StroomLayoutContext);
    const positie = posities.get(props.sleutel);
    const Icoon = ICONEN[(props.icoon as keyof typeof ICONEN)] ?? ListTodo;
    const faseLabel = props.fase === "moet" ? "Moet" : props.fase === "mag" ? "Mag" : "Deze week";
    const stijl: CSSProperties = positie
      ? { left: positie.left, top: positie.top, width: positie.width, transform: `rotate(${positie.rotate}deg)` }
      : { visibility: "hidden" };
    const inhoud = <>
      <span className="gskin2-stroom-kop">
        <span className="gskin2-stroom-icoon" aria-hidden="true"><Icoon size={15} strokeWidth={1.7} /></span>
        <span className="gskin2-stroom-badge">{faseLabel}</span>
        {props.soort && <span className="gskin2-stroom-soort">{props.soort}</span>}
        {props.test && <span className="gskin2-stroom-test">Test</span>}
        <span className="gskin2-stroom-nummer" aria-hidden="true">{String(props.nummer).padStart(2, "0")}</span>
      </span>
      <span className="gskin2-stroom-titel">{props.titel}</span>
      {props.detail && <span className="gskin2-stroom-detail">{props.detail}</span>}
      <span className="gskin2-stroom-voet">
        <span className="gskin2-stroom-bedrag">{props.bedrag}</span>
        {props.termijn && <span className="gskin2-stroom-termijn">{props.termijn}</span>}
      </span>
    </>;
    const klasse = `gskin2-stroom-kaart${props.dringend ? " is-dringend" : ""}`;
    return <div
      className={`gskin2-stroom-stap fase-${props.fase}${props.dringend ? " is-dringend" : ""}${props.test ? " is-test" : ""}`}
      data-stroom-stap
      data-sleutel={props.sleutel}
      style={stijl}
    >
      {props.koppelbaar
        ? <button type="button" className={klasse} onClick={event => context?.open(props.sleutel, event)}>{inhoud}</button>
        : <div className={klasse}>{inhoud}</div>}
    </div>;
  },
});

const Stroom = defineComponent({
  name: "Weekstroom",
  description: "Dynamische, organische stroom van taken voor deze week",
  props: z.object({ kaarten: z.array(Stap.ref) }),
  component: ({ props, renderNode }) => {
    const doos = useRef<HTMLDivElement>(null);
    const vlak = useRef<HTMLDivElement>(null);
    const [plan, zetPlan] = useState<{ breedte: number; hoogte: number; posities: Map<string, Positie> } | null>(null);
    const [paden, zetPaden] = useState<Pijl[]>([]);
    const [maat, zetMaat] = useState({ breedte: 0, hoogte: 0 });
    const laatstePlan = useRef("");
    const laatstePaden = useRef("");

    useLayoutEffect(() => {
      const kader = doos.current;
      const laag = vlak.current;
      if (!kader || !laag) return;
      const stappen = () => Array.from(laag.querySelectorAll<HTMLElement>("[data-stroom-stap]"));
      let raf = 0;

      const meet = () => {
        raf = 0;
        const elementen = stappen();
        const breedte = kader.clientWidth;
        if (!elementen.length || !breedte) return;
        const n = elementen.length;
        const smal = breedte < 560;
        const marge = Math.max(10, Math.round(breedte * 0.025));
        const tussen = smal ? 0 : Math.max(18, Math.round(breedte * 0.065));
        const heroBreedte = smal ? breedte - marge * 2 : Math.min(460, Math.max(260, Math.round(breedte * 0.70)));
        const laneMax = smal ? breedte - marge * 2 : Math.floor((breedte - marge * 2 - tussen) / 2);
        const breedteVoor = (i: number) => {
          if (i === 0) return heroBreedte;
          if (smal) return laneMax;
          const factor = [0.94, 1, 0.88, 0.98, 0.91][(i - 1) % 5];
          return Math.round(Math.min(laneMax, Math.max(180, laneMax * factor)));
        };
        const breedtes = elementen.map((_, i) => breedteVoor(i));
        // Eerst de definitieve breedte zetten, zodat de gemeten hoogte klopt.
        elementen.forEach((element, i) => { element.style.width = `${breedtes[i]}px`; });
        const hoogtes = elementen.map((element, i) => Math.max(60, element.offsetHeight || (i === 0 ? 168 : 150)));
        const sleutels = elementen.map(element => element.dataset.sleutel ?? "");
        const posities: Positie[] = new Array(n);

        if (smal) {
          let y = 4;
          for (let i = 0; i < n; i++) {
            const w = breedtes[i];
            const seed = hashSleutel(sleutels[i] || String(i));
            const jitterX = i === 0 ? 0 : ((seed % 5) - 2) * 3;
            const rotatie = i === 0 ? 0 : (i % 2 === 0 ? 1 : -1) * (0.9 + ((seed % 8) * 0.18));
            posities[i] = {
              left: Math.round(Math.max(0, Math.min(breedte - w, (breedte - w) / 2 + jitterX))),
              top: Math.round(y),
              width: w,
              rotate: rotatie,
            };
            y += hoogtes[i] + (i === 0 ? 34 : 28);
          }
        } else {
          posities[0] = { left: Math.round((breedte - heroBreedte) / 2), top: 4, width: heroBreedte, rotate: 0 };
          const heroOnder = 4 + hoogtes[0];
          let y = heroOnder + 46;
          let paar = 0;
          for (let start = 1; start < n; start += 2, paar++) {
            const eerste = start;
            const tweede = start + 1 < n ? start + 1 : null;
            // Wissel per rij van richting (links-naar-rechts, rechts-naar-links),
            // zodat de verticale pijl naar de vorige rij in dezelfde kolom blijft
            // en geen enkele pijl een andere kruist.
            const eersteLinks = paar % 2 === 0;
            const tweedeLinks = !eersteLinks;
            const verschuiving = 22 + ((hashSleutel(sleutels[eerste] || String(eerste)) % 3) * 4);
            const zet = (index: number, links: boolean, top: number) => {
              const w = breedtes[index];
              const seed = hashSleutel(sleutels[index] || String(index));
              const jitterX = ((seed % 5) - 2) * Math.max(2, breedte * 0.004);
              const x = links
                ? marge + Math.round(breedte * 0.012) + jitterX
                : breedte - marge - w - Math.round(breedte * 0.012) + jitterX;
              const rotatie = (links ? -1 : 1) * (0.9 + (((seed >> 7) % 8) * 0.18));
              posities[index] = {
                left: Math.round(Math.max(marge, Math.min(breedte - marge - w, x))),
                top: Math.round(top),
                width: w,
                rotate: rotatie,
              };
            };
            zet(eerste, eersteLinks, y);
            if (tweede !== null) {
              zet(tweede, tweedeLinks, y + verschuiving);
              y = Math.max(y + hoogtes[eerste], y + verschuiving + hoogtes[tweede]) + 42 + (paar % 2) * 4;
            } else {
              y = y + hoogtes[eerste] + 42;
            }
          }
        }

        const hoogte = Math.max(...posities.map((positie, i) => positie.top + hoogtes[i])) + 14;
        const nieuwePosities = new Map<string, Positie>();
        posities.forEach((positie, i) => nieuwePosities.set(sleutels[i], positie));
        const signatuur = `${breedte}|${hoogte}|${JSON.stringify(posities)}`;
        if (signatuur !== laatstePlan.current) {
          laatstePlan.current = signatuur;
          zetPlan({ breedte, hoogte, posities: nieuwePosities });
        }
      };
      const planLater = () => { if (!raf) raf = requestAnimationFrame(meet); };
      meet();
      const kijker = new ResizeObserver(planLater);
      kijker.observe(kader);
      stappen().forEach(element => kijker.observe(element));
      window.addEventListener("resize", planLater);
      const timers = [window.setTimeout(planLater, 80), window.setTimeout(planLater, 280), window.setTimeout(planLater, 640)];
      return () => {
        if (raf) cancelAnimationFrame(raf);
        kijker.disconnect();
        window.removeEventListener("resize", planLater);
        timers.forEach(timer => window.clearTimeout(timer));
      };
    }, [props.kaarten]);

    useLayoutEffect(() => {
      const kader = doos.current;
      const laag = vlak.current;
      if (!kader || !laag || !plan) return;
      let raf = 0;

      const teken = () => {
        raf = 0;
        const elementen = Array.from(laag.querySelectorAll<HTMLElement>("[data-stroom-stap]"));
        if (elementen.length < 2) {
          if (laatstePaden.current !== "") { laatstePaden.current = ""; zetPaden([]); }
          return;
        }
        const kr = kader.getBoundingClientRect();
        const zoom = kader.offsetWidth ? kr.width / kader.offsetWidth : 1;
        const schaal = zoom > 0 ? zoom : 1;
        const rects = elementen.map(element => {
          const r = element.getBoundingClientRect();
          return {
            left: (r.left - kr.left) / schaal,
            top: (r.top - kr.top) / schaal,
            right: (r.right - kr.left) / schaal,
            bottom: (r.bottom - kr.top) / schaal,
            width: r.width / schaal,
            height: r.height / schaal,
          };
        });
        const nieuwePaden: Pijl[] = [];
        for (let i = 0; i < rects.length - 1; i++) nieuwePaden.push(maakPijl(rects[i], rects[i + 1]));
        const breedte = Math.round(kader.offsetWidth);
        const hoogte = Math.round(kader.offsetHeight);
        const signatuur = `${breedte}|${hoogte}|${nieuwePaden.map(p => p.d).join("|")}`;
        if (signatuur === laatstePaden.current) return;
        laatstePaden.current = signatuur;
        zetPaden(nieuwePaden);
        zetMaat({ breedte, hoogte });
      };
      const planLater = () => { if (!raf) raf = requestAnimationFrame(teken); };
      teken();
      requestAnimationFrame(teken);
      const kijker = new ResizeObserver(planLater);
      kijker.observe(kader);
      laag.querySelectorAll<HTMLElement>("[data-stroom-stap]").forEach(element => kijker.observe(element));
      window.addEventListener("resize", planLater);
      const timers = [window.setTimeout(planLater, 100), window.setTimeout(planLater, 320), window.setTimeout(planLater, 700)];
      return () => {
        if (raf) cancelAnimationFrame(raf);
        kijker.disconnect();
        window.removeEventListener("resize", planLater);
        timers.forEach(timer => window.clearTimeout(timer));
      };
    }, [plan, props.kaarten]);

    return <StroomLayoutContext.Provider value={plan?.posities ?? new Map()}>
      <div ref={doos} className="gskin2-weekstroom" data-aantal={Math.min(props.kaarten.length, 8)}>
        <div ref={vlak} className="gskin2-weekstroom-layout" style={plan ? { height: plan.hoogte } : undefined}>
          {renderNode(props.kaarten)}
        </div>
        {maat.breedte > 0 && maat.hoogte > 0 ? <svg
          className="gskin2-weekstroom-pijlen"
          viewBox={`0 0 ${maat.breedte} ${maat.hoogte}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {paden.map((pijl, index) => <g key={index}>
            <path className="gskin2-stroom-pijl" d={pijl.d} pathLength={1} />
            <polygon className="gskin2-stroom-pijlkop" points={pijl.kop} />
          </g>)}
        </svg> : null}
      </div>
    </StroomLayoutContext.Provider>;
  },
});

const bibliotheek = createLibrary({ root: "Weekstroom", components: [Stroom, Stap] });

export function GskinWeekstroom({ items, onOpen }: {
  items: WeekstroomItem[];
  onOpen: (sleutel: string, event: MouseEvent<HTMLElement>) => void;
}) {
  const response = useMemo(() => {
    const kaarten = items.map((item, index) => {
      const waarden = [
        item.sleutel,
        index + 1,
        item.fase,
        item.soort,
        item.icoon,
        item.titel,
        item.detail,
        item.bedrag,
        item.termijn,
        item.dringend,
        item.test,
        item.koppelbaar,
      ].map(waarde => JSON.stringify(waarde));
      return "Stroomstap(" + waarden.join(", ") + ")";
    });
    return "root = Weekstroom([" + kaarten.join(", ") + "])";
  }, [items]);
  return <StroomContext.Provider value={{ open: onOpen }}>
    <Renderer library={bibliotheek} response={response} isStreaming={false} />
  </StroomContext.Provider>;
}
