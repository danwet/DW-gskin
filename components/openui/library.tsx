import { createLibrary, defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { blokken, ROOT_NAAM, ROOT_BESCHRIJVING } from "./defs";

/**
 * Client-renderers voor de blokkenbibliotheek. Alleen weergave plus twee vaste,
 * onschadelijke acties ("Bekijk factuur", "Open bijlage") die in de popup naar
 * bestaande lees-schermen verwijzen. Geen Gmail-, agenda- of betaaltools.
 */

const Samenvatting = defineComponent({
  name: "Samenvatting",
  description: blokken.Samenvatting.description,
  props: blokken.Samenvatting.props,
  component: ({ props }) => <p className="text-[14px] leading-6 text-[var(--ink)]">{props.tekst}</p>,
});

const Actie = defineComponent({
  name: "Actie",
  description: blokken.Actie.description,
  props: blokken.Actie.props,
  component: ({ props }) => (
    <div className="rounded-2xl bg-[var(--bg)] px-4 py-3">
      <p className="text-[11px] font-medium tracking-[0.08em] text-[var(--faint)]">Actie</p>
      <p className="mt-1 text-[15px] font-semibold text-[var(--ink)]">{props.tekst}</p>
      {props.deadline ? (
        <p className="tnum mt-1 text-[13px] font-medium text-[var(--danger)]">Uiterste datum · {props.deadline}</p>
      ) : null}
    </div>
  ),
});

const Deadline = defineComponent({
  name: "Deadline",
  description: blokken.Deadline.description,
  props: blokken.Deadline.props,
  component: ({ props }) => (
    <p className="text-[13px] font-medium text-[var(--ink)]">
      {props.hard ? "Uiterste datum · " : ""}
      {props.tekst}
      {!props.hard ? <span className="text-[var(--muted)]"> (geen harde deadline)</span> : null}
    </p>
  ),
});

const Gevolg = defineComponent({
  name: "Gevolg",
  description: blokken.Gevolg.description,
  props: blokken.Gevolg.props,
  component: ({ props }) => (
    <div className="rounded-2xl border border-[var(--line)] px-4 py-3">
      <p className="text-[11px] font-medium tracking-[0.08em] text-[var(--faint)]">Gevolg van wachten</p>
      <p className="mt-1 text-[14px] leading-6 text-[var(--ink)]">{props.tekst}</p>
      {props.bron ? <p className="mt-1 text-[12px] text-[var(--muted)]">Bron: {props.bron}</p> : null}
    </div>
  ),
});

const Factuur = defineComponent({
  name: "Factuur",
  description: blokken.Factuur.description,
  props: blokken.Factuur.props,
  component: ({ props }) => {
    const trigger = useTriggerAction();
    return (
      <div className="rounded-2xl bg-[var(--bg)] px-4 py-3">
        <p className="text-[11px] font-medium tracking-[0.08em] text-[var(--faint)]">Factuur</p>
        <p className="mt-1 text-[15px] font-semibold text-[var(--ink)]">{props.leverancier}</p>
        <p className="tnum mt-0.5 text-[13px] text-[var(--muted)]">
          {props.bedrag}
          {props.vervaldatum ? ` · uiterlijk ${props.vervaldatum}` : ""}
          {props.factuurnummer ? ` · ${props.factuurnummer}` : ""}
        </p>
        <button
          type="button"
          onClick={() => trigger("Bekijk factuur", undefined, { type: "bekijk_factuur", params: {} })}
          className="btn-secondary focus-ring mt-2 rounded-full px-3 py-1.5 text-[13px]"
        >
          Bekijk factuur
        </button>
      </div>
    );
  },
});

const Bijlage = defineComponent({
  name: "Bijlage",
  description: blokken.Bijlage.description,
  props: blokken.Bijlage.props,
  component: ({ props }) => {
    const trigger = useTriggerAction();
    return (
      <button
        type="button"
        onClick={() => trigger("Open bijlage", undefined, { type: "bekijk_bijlage", params: {} })}
        className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[13px]"
      >
        {props.label}
      </button>
    );
  },
});

const Bron = defineComponent({
  name: "Bron",
  description: blokken.Bron.description,
  props: blokken.Bron.props,
  component: ({ props }) => (
    <blockquote className="border-l-2 border-[var(--line)] pl-3 text-[13px] leading-6 text-[var(--muted)]">
      <p className="whitespace-pre-line">{props.tekst}</p>
      <p className="mt-1 text-[11px] text-[var(--faint)]">{props.bron}</p>
    </blockquote>
  ),
});

const Knop = defineComponent({
  name: "Knop",
  description: blokken.Knop.description,
  props: blokken.Knop.props,
  component: ({ props }) => {
    const trigger = useTriggerAction();
    return (
      <button
        type="button"
        onClick={() => trigger(props.label, undefined, { type: props.soort, params: {} })}
        className="btn-primary focus-ring rounded-full px-3 py-1.5 text-[13px]"
      >
        {props.label}
      </button>
    );
  },
});

const Concept = defineComponent({
  name: "Concept",
  description: blokken.Concept.description,
  props: blokken.Concept.props,
  component: ({ props }) => (
    <div className="rounded-2xl border border-[var(--line)] px-4 py-3">
      <p className="text-[11px] font-medium tracking-[0.08em] text-[var(--faint)]">Concept</p>
      <p className="mt-1 text-[14px] leading-6 whitespace-pre-line text-[var(--ink)]">{props.tekst}</p>
    </div>
  ),
});

const Inhoud = defineComponent({
  name: ROOT_NAAM,
  description: ROOT_BESCHRIJVING,
  props: z.object({
    blokken: z.array(
      z.union([Samenvatting.ref, Actie.ref, Deadline.ref, Gevolg.ref, Factuur.ref, Bijlage.ref, Bron.ref, Knop.ref, Concept.ref]),
    ),
  }),
  component: ({ props, renderNode }) => <div className="flex flex-col gap-3">{renderNode(props.blokken)}</div>,
});

export const openuiLibrary = createLibrary({
  root: ROOT_NAAM,
  components: [Inhoud, Samenvatting, Actie, Deadline, Gevolg, Factuur, Bijlage, Bron, Knop, Concept],
});
