import type { WeekstroomItem } from "@/components/GskinWeekstroom";

// TIJDELIJK: vijf fictieve testitems voor het ontwerpen van de weekstroom.
// Verwijder dit bestand en de import in components/GskinVooruitzicht.tsx
// om de testitems weer weg te halen.
export function weekstroomTestitems(dashboardDag: string): WeekstroomItem[] {
  const basis = new Date(dashboardDag + "T12:00:00Z");
  const datum = (offset: number) => new Date(basis.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
  const dag = (offset: number) => {
    const d = new Date(basis.getTime() + offset * 86_400_000);
    return d.toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  };
  const vandaag = "Vandaag";
  const over = (offset: number) => dag(offset);
  return [
    {
      sleutel: "test:factuur-zonneplan",
      fase: "moet",
      soort: "Factuur",
      icoon: "factuur",
      titel: "Betaal factuur ZonnePlan",
      detail: "Testfactuur · #2026-0417",
      bedrag: "€ 184,50",
      termijn: vandaag,
      dringend: true,
      test: true,
      koppelbaar: true,
      datum: datum(0),
    },
    {
      sleutel: "test:mail-lotte",
      fase: "moet",
      soort: "E-mail",
      icoon: "mail",
      titel: "Beantwoord e-mail van Lotte",
      detail: "Vraag over de offerte · wacht op antwoord",
      bedrag: "",
      termijn: vandaag,
      dringend: true,
      test: true,
      koppelbaar: true,
      datum: datum(0),
    },
    {
      sleutel: "test:factuur-kpn",
      fase: "mag",
      soort: "Factuur",
      icoon: "factuur",
      titel: "Betaal factuur KPN",
      detail: "Testfactuur · #KPN-8842",
      bedrag: "€ 47,90",
      termijn: over(2),
      dringend: false,
      test: true,
      koppelbaar: true,
      datum: datum(2),
    },
    {
      sleutel: "test:mail-mark",
      fase: "mag",
      soort: "E-mail",
      icoon: "mail",
      titel: "Beantwoord e-mail van Mark",
      detail: "Leverdatum project · wacht op antwoord",
      bedrag: "",
      termijn: over(3),
      dringend: false,
      test: true,
      koppelbaar: true,
      datum: datum(3),
    },
    {
      sleutel: "test:agenda-overleg",
      fase: "week",
      soort: "Afspraak",
      icoon: "agenda",
      titel: "Overleg weekplanning",
      detail: "Fictief agenda-item",
      bedrag: "",
      termijn: `${over(1)} · 10:00`,
      dringend: false,
      test: true,
      koppelbaar: true,
      datum: datum(1),
      tijd: "10:00",
    },
  ];
}
