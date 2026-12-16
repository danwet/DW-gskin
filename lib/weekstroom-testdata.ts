import type { FocusActie } from "@/components/GskinFocusdashboard";

// TIJDELIJK: vijf fictieve testitems voor het ontwerpen van het post-it-dashboard.
// Verwijder dit bestand en de import in components/GskinVooruitzicht.tsx
// om de testitems weer weg te halen.
export function weekstroomTestitems(dashboardDag: string): FocusActie[] {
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
      detail: "ZonnePlan",
      bedrag: "€ 184,50",
      termijn: vandaag,
      dringend: true,
      test: true,
      datum: datum(0),
    },
    {
      sleutel: "test:mail-lotte",
      fase: "moet",
      soort: "E-mail",
      icoon: "mail",
      titel: "Beantwoord e-mail van Lotte",
      detail: "Lotte",
      bedrag: "",
      termijn: vandaag,
      dringend: true,
      test: true,
      datum: datum(0),
    },
    {
      sleutel: "test:factuur-kpn",
      fase: "mag",
      soort: "Factuur",
      icoon: "factuur",
      titel: "Betaal factuur KPN",
      detail: "KPN",
      bedrag: "€ 47,90",
      termijn: over(2),
      dringend: false,
      test: true,
      datum: datum(2),
    },
    {
      sleutel: "test:mail-mark",
      fase: "mag",
      soort: "E-mail",
      icoon: "mail",
      titel: "Beantwoord e-mail van Mark",
      detail: "Mark",
      bedrag: "",
      termijn: over(3),
      dringend: false,
      test: true,
      datum: datum(3),
    },
    {
      sleutel: "test:mail-noor",
      fase: "mag",
      soort: "E-mail",
      icoon: "mail",
      titel: "Beantwoord e-mail van Noor",
      detail: "Noor",
      bedrag: "",
      termijn: over(4),
      dringend: false,
      test: true,
      datum: datum(4),
    },
  ];
}
