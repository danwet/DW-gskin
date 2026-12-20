export type WeerSoort = "helder" | "half" | "bewolkt" | "mist" | "regen" | "sneeuw" | "onweer" | "onbekend";

export const WEER_OPTIES: { id: WeerSoort | "auto"; label: string }[] = [
  { id: "auto", label: "Auto (weerbericht)" },
  { id: "helder", label: "Helder" },
  { id: "half", label: "Half bewolkt" },
  { id: "bewolkt", label: "Bewolkt" },
  { id: "mist", label: "Mist" },
  { id: "regen", label: "Regen" },
  { id: "sneeuw", label: "Sneeuw" },
  { id: "onweer", label: "Onweer" },
];

export function weerSoort(condition?: string | null): WeerSoort {
  if (!condition) return "onbekend";
  const c = condition.toLowerCase();
  if (/onweer|thunder|storm/.test(c)) return "onweer";
  if (/sneeuw|snow|hagel|ijzel/.test(c)) return "sneeuw";
  if (/regen|buien|motregen|rain|drizzle|shower/.test(c)) return "regen";
  if (/mist|fog|nevel|haze/.test(c)) return "mist";
  if (/half|vrij helder|partly|scattered/.test(c)) return "half";
  if (/bewolkt|overcast|cloud/.test(c)) return "bewolkt";
  if (/helder|clear|zon/.test(c)) return "helder";
  return "onbekend";
}

export function weerZonZichtbaarheid(soort: WeerSoort): number {
  switch (soort) {
    case "helder": return 1;
    case "half": return 0.78;
    case "bewolkt": return 0.32;
    case "mist": return 0.4;
    case "regen": return 0.26;
    case "sneeuw": return 0.32;
    case "onweer": return 0.2;
    default: return 1;
  }
}
