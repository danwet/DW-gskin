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
  licht("1-zolder",1,1,"Zolder",[9.6,30,16.8,38.4]),
  licht("1-etage-links",1,1,"Etage links",[7,46.4,14.4,55.6],false),
  licht("1-etage-rechts",1,1,"Etage rechts",[16.6,46.4,20.6,55.6],false),
  licht("1-beneden",1,1,"Woonkamer",[7,61.2,14.6,74.6]),
  licht("1-deur",1,1,"Voordeur",[16.7,61.4,20.5,75]),
  licht("2-boven-links",2,2,"Boven links",[27.4,40.4,32.5,52.2],false),
  licht("2-boven-rechts",2,2,"Boven rechts",[35.1,40.4,38,52.2],false),
  licht("2-beneden",2,2,"Woonkamer",[25.3,56.4,34.8,75]),
  licht("2-deur",2,2,"Boven voordeur",[36.1,56.8,39.7,64.6]),
  licht("3-boven",3,3,"Boven",[48.2,38.4,53.3,50.6],false),
  licht("3-beneden",3,3,"Woonkamer",[45.1,56.6,53.3,71.8]),
  licht("3-deur-boven",3,3,"Boven voordeur",[54.8,56.2,58.1,62.2],false),
  licht("3-deur",3,3,"Voordeur",[54.8,62.2,58.1,67.4],false),
  licht("4-balkon",4,4,"Balkon boven",[65.9,39.4,71.6,49],false),
  licht("4-erker",4,4,"Erker links",[63.3,57,74.6,75.4]),
  licht("4-boven-links",4,5,"Boven links",[77.1,39.4,82.3,47.4],false),
  licht("4-boven-rechts",4,5,"Boven rechts",[87.5,39.4,92.6,47.4]),
  licht("4-deur",4,5,"Boven voordeur",[77.6,56.6,82.2,64.8]),
  licht("4-erker-rechts",4,5,"Erker rechts",[84.7,57.4,94.1,75.4]),
  licht("4-zijraam",4,5,"Zijraam",[97,55,99.5,62]),
  licht("1-buiten",1,1,"Tuinlicht",[10.5,80,20.2,87],true,"exterior"),
  licht("1-deurlamp",1,1,"Deurlamp",[18.5,61.6,22.7,71],true,"exterior"),
  licht("2-buiten",2,2,"Tuinlicht",[30.8,80.6,39.7,87],true,"exterior"),
  licht("2-pad",2,2,"Padlicht",[30.6,73,35.8,80.6],true,"exterior"),
  licht("2-deurlamp",2,2,"Deurlamp",[38.1,58.8,42.4,69],true,"exterior"),
  licht("3-deurlamp",3,3,"Lamp bij voordeur",[52.2,59.8,55,68.6],false,"exterior"),
  licht("3-deurlamp-rechts",3,3,"Lamp rechts bij voordeur",[58.1,58.8,62.5,68.2],false,"exterior"),
  licht("3-tuin",3,3,"Tuinlicht",[46.5,77.6,54.6,85],true,"exterior"),
  licht("4-buiten-links",4,4,"Tuinlicht links",[60.7,71.6,64.6,80.4],true,"exterior"),
  licht("4-deurlamp-links",4,4,"Licht bij de voordeur",[73.9,55.6,77.1,64.2],true,"exterior"),
  licht("4-pad-links",4,4,"Padlamp links",[74.2,71,77.5,80],true,"exterior"),
  licht("4-pad-rechts",4,5,"Padlamp rechts",[82.3,71,85.6,79.4],true,"exterior"),
  licht("4-buiten-rechts",4,5,"Tuinlicht rechts",[81.6,79.4,89.7,87.2],true,"exterior"),
  licht("4-deurlamp-rechts",4,5,"Buitenlamp rechts",[78.6,64.4,81,69.2],true,"exterior"),
];

export const CUSTOM_LICHTEN = [...new Set(LICHTPUNTEN.filter(punt => punt.aan).map(punt => punt.id))];

export function lichtClip(punt: Lichtpunt) {
  const [links,boven,rechts,onder] = punt.vlak;
  return "inset(" + boven + "% " + (100-rechts) + "% " + (100-onder) + "% " + links + "%)";
}
