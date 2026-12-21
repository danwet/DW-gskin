export const HUIS_NAMEN = [
  "Donkere kap (links)",
  "Puntgevel",
  "Baksteen met erker",
  "Woning rechts",
] as const;

export type Lichtpunt = { id: string; huis: number; masker: number; soort: "windows" | "exterior"; naam: string; vlak: [number, number, number, number]; aan: boolean };

function licht(id: string, huis: number, masker: number, naam: string, vlak: Lichtpunt["vlak"], aan = true, soort: Lichtpunt["soort"] = "windows"): Lichtpunt {
  return { id, huis, masker, soort, naam, vlak, aan };
}

// Coördinaten in procenten van de complete straatillustratie.
export const LICHTPUNTEN: Lichtpunt[] = [
  licht("1-zolder",1,1,"Zolder",[9,29,17,39]),
  licht("1-etage-links",1,1,"Etage links",[6,46,15,56],false),
  licht("1-etage-rechts",1,1,"Etage rechts",[16,46,21,56],false),
  licht("1-beneden",1,1,"Woonkamer",[6,60,15,74]),
  licht("1-deur",1,1,"Voordeur",[16,61,21,73]),
  licht("2-boven-links",2,2,"Boven links",[27,39,33,53],false),
  licht("2-boven-rechts",2,2,"Boven rechts",[35,40,39,53],false),
  licht("2-beneden",2,2,"Woonkamer",[25,56,35,74]),
  licht("2-deur",2,2,"Boven voordeur",[36,56,40,64]),
  licht("3-boven",3,3,"Boven",[48,38,54,51],false),
  licht("3-beneden",3,3,"Woonkamer",[44,56,54,73]),
  licht("3-deur-boven",3,3,"Boven voordeur",[54,56,59,62.2],false),
  licht("3-deur",3,3,"Voordeur",[54,62.2,59,69],false),
  licht("4-balkon",4,4,"Balkon boven",[65,38,73,49],false),
  licht("4-erker",4,4,"Erker links",[63,56,76,74]),
  licht("4-boven-links",4,5,"Boven links",[77,38,83,47],false),
  licht("4-boven-rechts",4,5,"Boven rechts",[87,38,93,47]),
  licht("4-deur",4,5,"Boven voordeur",[77,56,83,64]),
  licht("4-erker-rechts",4,5,"Erker rechts",[84,56,96,74]),
  licht("4-zijraam",4,5,"Zijraam",[96,54,100,63]),
  licht("1-buiten",1,1,"Tuinlicht",[6,78,23,89],true,"exterior"),
  licht("1-deurlamp",1,1,"Deurlamp",[18,60,23,70],true,"exterior"),
  licht("2-buiten",2,2,"Tuinlicht",[27,80,42,90],true,"exterior"),
  licht("2-pad",2,2,"Padlicht",[27,74,38,81],true,"exterior"),
  licht("2-deurlamp",2,2,"Deurlamp",[37.5,60,41.5,69],true,"exterior"),
  licht("3-deurlamp",3,3,"Lamp bij voordeur",[52,61,56,69],false,"exterior"),
  licht("3-tuin",3,3,"Tuinlicht",[42,78,55,88],true,"exterior"),
  licht("4-buiten-links",4,4,"Tuinlicht links",[67,79,83,90],true,"exterior"),
  licht("4-deurlamp-links",4,4,"Licht bij de voordeur",[75,57,83,74],true,"exterior"),
  licht("4-pad-links",4,4,"Padlamp links",[75,73,78,79],true,"exterior"),
  licht("4-pad-rechts",4,4,"Padlamp rechts",[82,72,86,79],true,"exterior"),
  licht("4-buiten-rechts",4,5,"Tuinlicht rechts",[80,78,91,89],true,"exterior"),
  licht("4-deurlamp-links",4,5,"Licht bij de voordeur",[76,55,83,70],true,"exterior"),
  licht("4-deurlamp-rechts",4,5,"Buitenlamp rechts",[91,58,97,76],true,"exterior"),
];

export const CUSTOM_LICHTEN = [...new Set(LICHTPUNTEN.filter(punt => punt.aan).map(punt => punt.id))];

export function lichtClip(punt: Lichtpunt) {
  const [links,boven,rechts,onder] = punt.vlak;
  return "inset(" + boven + "% " + (100-rechts) + "% " + (100-onder) + "% " + links + "%)";
}
