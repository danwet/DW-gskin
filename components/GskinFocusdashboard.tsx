"use client";

import { createContext, useContext, useMemo, useRef, type MouseEvent } from "react";
import { action, createLibrary, defineAction, defineComponent, Renderer, useTriggerAction, type ActionPlan } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { CheckSquare, ChevronDown, ChevronUp, FileText, ListTodo, Mail } from "lucide-react";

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

const ICONEN = {
  factuur: FileText,
  mail: Mail,
  agenda: CheckSquare,
  taak: ListTodo,
} as const;

const maakActieSchema = () => z.object({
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

function FaseBadge({ fase }: { fase: string }) {
  const label = fase === "moet" ? "Moet" : fase === "mag" ? "Mag" : "Deze week";
  return <span className="gskin2-focus-badge">{label}</span>;
}

const Focuskaart = defineComponent({
  name: "Focuskaart",
  description: "De aandachtstaak van nu, groot en gecentreerd",
  props: maakActieSchema(),
  component: ({ props }) => {
    const klik = gebruikActie(props);
    const Icoon = ICONEN[(props.icoon as keyof typeof ICONEN)] ?? ListTodo;
    return <div className={`gskin2-focus-hero fase-${props.fase}${props.dringend ? " is-dringend" : ""}${props.test ? " is-test" : ""}`}>
      <button type="button" className="gskin2-focus-kaart" onClick={klik}>
        <span className="gskin2-focus-glow" aria-hidden="true" />
        <span className="gskin2-focus-kop">
          <span className="gskin2-focus-icoon" aria-hidden="true"><Icoon size={19} strokeWidth={1.6} /></span>
          <span className="gskin2-focus-nu"><span className="gskin2-focus-puls" aria-hidden="true" />Nu</span>
          <FaseBadge fase={props.fase} />
          {props.soort && <span className="gskin2-focus-soort">{props.soort}</span>}
          {props.test && <span className="gskin2-focus-test">Test</span>}
          <span className="gskin2-focus-nummer" aria-hidden="true">{String(props.nummer).padStart(2, "0")}</span>
        </span>
        <span className="gskin2-focus-titel">{props.titel}</span>
        {props.detail && <span className="gskin2-focus-detail">{props.detail}</span>}
        <span className="gskin2-focus-voet">
          <span className="gskin2-focus-bedrag">{props.bedrag}</span>
          {props.termijn && <span className="gskin2-focus-termijn">{props.termijn}</span>}
        </span>
      </button>
    </div>;
  },
});

const VolgendeActie = defineComponent({
  name: "VolgendeActie",
  description: "Een volgende actie in de rail onder de focuskaart",
  props: maakActieSchema(),
  component: ({ props }) => {
    const klik = gebruikActie(props);
    const Icoon = ICONEN[(props.icoon as keyof typeof ICONEN)] ?? ListTodo;
    return <li className={`gskin2-focus-stap fase-${props.fase}${props.dringend ? " is-dringend" : ""}${props.test ? " is-test" : ""}`}>
      <button type="button" className="gskin2-focus-rij" onClick={klik}>
        <span className="gskin2-focus-stip" aria-hidden="true"><Icoon size={14} strokeWidth={1.7} /></span>
        <span className="gskin2-focus-rij-inhoud">
          <span className="gskin2-focus-rij-kop">
            <FaseBadge fase={props.fase} />
            {props.soort && <span className="gskin2-focus-soort">{props.soort}</span>}
            {props.test && <span className="gskin2-focus-test">Test</span>}
            <span className="gskin2-focus-rij-nummer" aria-hidden="true">{String(props.nummer).padStart(2, "0")}</span>
          </span>
          <span className="gskin2-focus-rij-titel">{props.titel}</span>
          {props.detail && <span className="gskin2-focus-rij-detail">{props.detail}</span>}
        </span>
        <span className="gskin2-focus-rij-rechts">
          {props.bedrag && <strong className="gskin2-focus-rij-bedrag">{props.bedrag}</strong>}
          {props.termijn && <span className="gskin2-focus-rij-termijn">{props.termijn}</span>}
        </span>
      </button>
    </li>;
  },
});

const Focusdashboard = defineComponent({
  name: "Focusdashboard",
  description: "Dashboard met één duidelijke focuskaart en een uitklapbare rail met volgende acties",
  props: z.object({
    open: z.boolean(),
    hoofd: Focuskaart.ref,
    volgende: z.array(VolgendeActie.ref),
    schakel: action().optional(),
  }),
  component: ({ props, renderNode }) => {
    const trigger = useTriggerAction();
    const aantal = props.volgende.length;
    const uitgeklapt = props.open !== false;
    const zichtbaar = uitgeklapt ? props.volgende : props.volgende.slice(0, 2);
    const kanSchakelen = aantal > 2;
    return <div className="gskin2-focusdashboard">
      {renderNode(props.hoofd)}
      {aantal > 0 && <section className="gskin2-focus-volgend" aria-label="Volgende acties">
        <div className="gskin2-focus-volgend-kop">
          <span className="gskin2-focus-volgend-titel">Hierna</span>
          <small>{aantal} {aantal === 1 ? "actie" : "acties"}</small>
          {kanSchakelen && props.schakel && <button type="button" className="gskin2-focus-schakel"
            aria-expanded={uitgeklapt}
            onClick={() => void trigger(uitgeklapt ? "Minder acties tonen" : "Alle acties tonen", undefined, props.schakel as unknown as ActionPlan)}>
            {uitgeklapt ? <ChevronUp size={14} strokeWidth={1.8} aria-hidden="true" /> : <ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" />}
            <span>{uitgeklapt ? "Minder" : `Alles (${aantal})`}</span>
          </button>}
        </div>
        <ol className="gskin2-focus-rail">{renderNode(zichtbaar)}</ol>
      </section>}
    </div>;
  },
});

const bibliotheek = createLibrary({
  root: "Focusdashboard",
  components: [Focusdashboard, Focuskaart, VolgendeActie],
  actions: [OpenActie],
});

function stapArgumenten(item: FocusActie, nummer: number): string {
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
  const hoofd = "Focuskaart(" + stapArgumenten(items[0], 1) + ")";
  const volgende = items.slice(1).map((item, index) => "VolgendeActie(" + stapArgumenten(item, index + 2) + ")");
  return [
    "$open = true",
    "schakel = Action([@Set($open, !$open)])",
    "hoofd = " + hoofd,
    "volgende = [" + volgende.join(", ") + "]",
    "root = Focusdashboard($open, hoofd, volgende, schakel)",
  ].join("\n");
}

export function GskinFocusdashboard({ items, onOpen }: {
  items: FocusActie[];
  onOpen: (sleutel: string, event: MouseEvent<HTMLElement> | null) => void;
}) {
  const response = useMemo(() => focusProgramma(items), [items]);
  const bron = useRef<MouseEvent<HTMLElement> | null>(null);
  const context = useMemo<ActieContextValue>(() => ({
    bron: event => { bron.current = event; },
    open: sleutel => {
      const event = bron.current;
      bron.current = null;
      onOpen(sleutel, event);
    },
  }), [onOpen]);
  if (!items.length) return null;
  return <ActieContext.Provider value={context}>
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
  </ActieContext.Provider>;
}
