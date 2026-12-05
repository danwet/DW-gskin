import "server-only";

import { createLibrary, defineComponent } from "@openuidev/lang-core";
import { z } from "zod/v4";
import { blokken, ROOT_NAAM, ROOT_BESCHRIJVING } from "@/components/openui/defs";

/**
 * Server-veilige bibliotheekspecificatie: dezelfde namen/beschrijvingen/props
 * als de client-renderers, maar zonder React. Hiermee bouwen we het
 * systeemprompt dat het model leert OpenUI Lang te schrijven.
 */
const Samenvatting = defineComponent({
  name: "Samenvatting",
  description: blokken.Samenvatting.description,
  props: blokken.Samenvatting.props,
  component: null as never,
});
const Actie = defineComponent({
  name: "Actie",
  description: blokken.Actie.description,
  props: blokken.Actie.props,
  component: null as never,
});
const Deadline = defineComponent({
  name: "Deadline",
  description: blokken.Deadline.description,
  props: blokken.Deadline.props,
  component: null as never,
});
const Gevolg = defineComponent({
  name: "Gevolg",
  description: blokken.Gevolg.description,
  props: blokken.Gevolg.props,
  component: null as never,
});
const Factuur = defineComponent({
  name: "Factuur",
  description: blokken.Factuur.description,
  props: blokken.Factuur.props,
  component: null as never,
});
const Bijlage = defineComponent({
  name: "Bijlage",
  description: blokken.Bijlage.description,
  props: blokken.Bijlage.props,
  component: null as never,
});
const Bron = defineComponent({
  name: "Bron",
  description: blokken.Bron.description,
  props: blokken.Bron.props,
  component: null as never,
});
const Knop = defineComponent({
  name: "Knop",
  description: blokken.Knop.description,
  props: blokken.Knop.props,
  component: null as never,
});
const Concept = defineComponent({
  name: "Concept",
  description: blokken.Concept.description,
  props: blokken.Concept.props,
  component: null as never,
});

const Inhoud = defineComponent({
  name: ROOT_NAAM,
  description: ROOT_BESCHRIJVING,
  props: z.object({
    blokken: z.array(
      z.union([Samenvatting.ref, Actie.ref, Deadline.ref, Gevolg.ref, Factuur.ref, Bijlage.ref, Bron.ref, Knop.ref, Concept.ref]),
    ),
  }),
  component: null as never,
});

const bibliotheek = createLibrary({
  root: ROOT_NAAM,
  components: [Inhoud, Samenvatting, Actie, Deadline, Gevolg, Factuur, Bijlage, Bron, Knop, Concept],
});

export function openuiSysteemPrompt(options?: Parameters<typeof bibliotheek.prompt>[0]): string {
  return bibliotheek.prompt(options);
}
