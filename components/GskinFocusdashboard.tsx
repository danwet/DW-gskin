"use client";

import { createContext, useContext, useLayoutEffect, useMemo, useRef, type CSSProperties, type MouseEvent } from "react";
import { action, createLibrary, defineAction, defineComponent, Renderer, useTriggerAction, type ActionPlan } from "@openuidev/react-lang";
import { z } from "zod/v4";

export type FocusActie = {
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
  /** Alleen voor sortering van tijdelijke testitems; gaat niet naar OpenUI. */
  datum?: string;
  tijd?: string;
};

type ActieContextValue = {
  bron: (event: MouseEvent<HTMLElement>) => void;
  open: (sleutel: string) => void;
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
  const verschuivingen = [0, 8, 3, 12, 5, 10, 2, 14];
  const zijwaarts = [-2, 2, 0, 3, -3, 1, -1, 2];
  const index = (Math.max(1, nummer) - 1) % hoeken.length;
  const hoek = (eerste ? -1.8 : hoeken[index]) + ((hash % 7) - 3) * 0.18;
  const y = eerste ? 0 : verschuivingen[index] + ((hash >> 5) % 3);
  const x = eerste ? 0 : zijwaarts[index] + ((hash >> 8) % 3) - 1;
  return {
    transform: `translate(${x}px, ${y}px) rotate(${hoek.toFixed(2)}deg)`,
    tint: `gskin2-sticky-tint-${hash % 5}`,
    zIndex: 2 + (hash % 3),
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
  const basis = [18, 6, 27, 13, 31, 9, 23, 15];
  const index = (Math.max(1, nummer) - 1) % basis.length;
  const extra = ((hashVan(sleutel + ":regel2") % 5) - 2) * 1.4;
  return `${Math.max(2, Math.round(basis[index] + extra))}px`;
}

function streepPad(sleutel: string): string {
  const hash = hashVan(sleutel || "streep");
  const links = 2 + (hash % 4);
  const rechts = 94 - ((hash >> 3) % 5);
  const eersteBocht = 24 + ((hash >> 6) % 16);
  const tweedeBocht = 60 + ((hash >> 10) % 18);
  const hoogte = 3 + ((hash >> 14) % 4);
  const diepte = 6 + ((hash >> 18) % 3);
  return `M ${links} ${diepte} C ${eersteBocht} ${diepte - hoogte}, ${tweedeBocht} ${diepte - hoogte + 1}, ${rechts} ${diepte - 1} S ${rechts - 10} ${diepte + 1}, ${rechts - 16} ${diepte}`;
}

function cirkelPad(sleutel: string): string {
  const hash = hashVan(sleutel || "nu");
  const cx = 32 + ((hash % 7) - 3) * 0.65;
  const cy = 22 + (((hash >> 3) % 7) - 3) * 0.55;
  const rx = 20.8 + ((hash >> 6) % 7) * 0.65;
  const ry = 11.8 + ((hash >> 10) % 6) * 0.48;
  const draai = (((hash >> 14) % 13) - 6) * 0.032;
  const scheef = (((hash >> 17) % 11) - 5) * 0.026;
  const wiebelFase = (((hash >> 20) % 11) - 5) * 0.38;
  const startHoek = -2.68 + (((hash >> 24) % 7) - 3) * 0.055;
  const overschot = 0.992 + ((hash >> 27) % 4) * 0.006;
  const tailLengte = 0.19 + ((hash >> 29) % 6) * 0.05;
  const tailHoogte = 0.64 + ((hash >> 31) % 5) * 0.045;
  const cos = Math.cos(draai);
  const sin = Math.sin(draai);
  const naar = (x: number, y: number): [number, number] => {
    const schuin = x + y * scheef;
    return [cx + schuin * cos - y * sin, cy + schuin * sin + y * cos];
  };
  const punten: [number, number][] = [];
  const stappen = 22;
  for (let i = 0; i < stappen; i++) {
    const t = i / (stappen - 1);
    const hoek = startHoek + t * Math.PI * 2 * overschot;
    const wiebel = 1
      + Math.sin(hoek * 2 + wiebelFase) * 0.028
      + Math.sin(hoek * 5 - wiebelFase) * 0.014
      + (((hash >> ((i * 3) % 20)) % 5) - 2) * 0.003;
    punten.push(naar(Math.cos(hoek) * rx * wiebel, Math.sin(hoek) * ry * wiebel));
  }
  const binnendraai = startHoek + 0.1 + ((hash >> 3) % 5) * 0.035;
  const binnen = 0.77 + ((hash >> 8) % 5) * 0.04;
  const tailBocht = ((hash >> 13) % 5) * 0.025;
  punten.push(
    naar(Math.cos(binnendraai) * rx * binnen, Math.sin(binnendraai) * ry * binnen),
    naar(-rx * 0.38, -ry * (tailHoogte + 0.03)),
    naar(0, -ry * (tailHoogte + 0.06 + tailBocht)),
    naar(rx * tailLengte, -ry * (tailHoogte - tailBocht)),
  );
  const rond = (n: number) => Math.round(n * 100) / 100;
  let d = `M ${rond(punten[0][0])} ${rond(punten[0][1])}`;
  for (let i = 1; i < punten.length - 1; i++) {
    const punt = punten[i];
    const volgende = punten[i + 1];
    const mid: [number, number] = [(punt[0] + volgende[0]) / 2, (punt[1] + volgende[1]) / 2];
    d += ` Q ${rond(punt[0])} ${rond(punt[1])} ${rond(mid[0])} ${rond(mid[1])}`;
  }
  const laatste = punten[punten.length - 1];
  return d + ` Q ${rond(laatste[0])} ${rond(laatste[1])} ${rond(laatste[0])} ${rond(laatste[1])}`;
}
function gebruikActie(props: { sleutel: string; titel: string; actie?: unknown }) {
  const context = useContext(ActieContext);
  const trigger = useTriggerAction();
  return (event: MouseEvent<HTMLElement>) => {
    context?.bron(event);
    if (props.actie) {
      void trigger(props.titel, undefined, props.actie as unknown as ActionPlan);
      return;
    }
    context?.open(props.sleutel);
  };
}

const Postit = defineComponent({
  name: "Postit",
  description: "Een gele sticky note met één actie, de afzender en eventueel de termijn rechtsboven",
  props: notitieSchema,
  component: ({ props }) => {
    const klik = gebruikActie(props);
    const eerste = props.nummer === 1;
    const stijl = plakStijl(props.sleutel, props.nummer, eerste);
    const kantel = tekstKantel(props.sleutel, props.nummer);
    const actieKanteling = actieKantel(props.sleutel, props.nummer);
    const marge = actieMarge(props.sleutel, props.nummer);
    const regel2 = regel2Start(props.sleutel, props.nummer);
    return <div className={`gskin2-sticky-plek ${stijl.tint}${eerste ? " is-eerst" : ""}`} style={{ transform: stijl.transform, zIndex: stijl.zIndex }}>
      <button type="button" className={`gskin2-sticky-noot${props.dringend ? " is-dringend" : ""}`} style={{ "--tekst-kantel": kantel, "--actie-kantel": actieKanteling, "--actie-marge": marge, "--regel2-start": regel2 } as CSSProperties} onClick={klik}>
        {props.dringend && <span className="gskin2-sticky-nu">
          <span className="gskin2-sticky-nu-tekst">Nu</span>
          <svg viewBox="0 0 64 44" preserveAspectRatio="none" aria-hidden="true">
            <path d={cirkelPad(props.sleutel)} />
          </svg>
        </span>}
        {props.termijn && <span className="gskin2-sticky-deadline">
          {props.termijn}
          <svg className="gskin2-sticky-streep" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true">
            <path d={streepPad(props.sleutel)} />
          </svg>
        </span>}
        <span className="gskin2-sticky-actie">{props.titel}</span>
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

function notitieArgumenten(item: FocusActie, nummer: number): string {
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
  ].map(waarde => JSON.stringify(waarde));
  return waarden.join(", ") + ", @OpenActie(" + JSON.stringify(item.sleutel) + ")";
}

function focusProgramma(items: FocusActie[]): string {
  if (!items.length) return "";
  const notities = items.map((item, index) => "Postit(" + notitieArgumenten(item, index + 1) + ")");
  return "root = Focusdashboard([" + notities.join(", ") + "])";
}

export function GskinFocusdashboard({ items, onOpen }: {
  items: FocusActie[];
  onOpen: (sleutel: string, event: MouseEvent<HTMLElement> | null) => void;
}) {
  const response = useMemo(() => focusProgramma(items), [items]);
  const bron = useRef<MouseEvent<HTMLElement> | null>(null);
  const houderRef = useRef<HTMLDivElement | null>(null);
  const context = useMemo<ActieContextValue>(() => ({
    bron: event => { bron.current = event; },
    open: sleutel => {
      const event = bron.current;
      bron.current = null;
      onOpen(sleutel, event);
    },
  }), [onOpen]);

  useLayoutEffect(() => {
    const houder = houderRef.current;
    if (!houder) return;
    let actief = true;
    let laatsteBreedte = 0;
    const meet = () => {
      if (!actief) return;
      const wand = houder.querySelector<HTMLElement>(".gskin2-sticky-wall");
      if (!wand) return;
      const noten = Array.from(wand.querySelectorAll<HTMLElement>(".gskin2-sticky-noot"));
      if (!noten.length) return;
      wand.style.removeProperty("--noot-hoogte");
      const hoogte = Math.ceil(Math.max(...noten.map(noot => noot.offsetHeight)));
      wand.style.setProperty("--noot-hoogte", `${hoogte}px`);
    };
    meet();
    const ro = new ResizeObserver(entries => {
      const breedte = entries[0]?.contentRect.width ?? houder.clientWidth;
      if (Math.abs(breedte - laatsteBreedte) < 0.5) return;
      laatsteBreedte = breedte;
      meet();
    });
    ro.observe(houder);
    laatsteBreedte = houder.clientWidth;
    document.fonts?.ready.then(() => meet()).catch(() => {});
    return () => {
      actief = false;
      ro.disconnect();
    };
  }, [response]);

  if (!items.length) return null;
  return <ActieContext.Provider value={context}>
    <div ref={houderRef} className="gskin2-sticky-houder">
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
}
