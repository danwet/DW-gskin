export const NOTITIE_FONTS = [
  { id: "bustone", label: "Bustone", family: "Bustone" },
  { id: "brittany", label: "Brittany Signature", family: "Brittany Signature" },
  { id: "antro", label: "Antro Vectra", family: "Antro Vectra" },
  { id: "antro-bolder", label: "Antro Vectra Bolder", family: "Antro Vectra Bolder" },
  { id: "phontphreaks", label: "PhontPhreaks Handwriting", family: "PhontPhreaks Handwriting" },
  { id: "quetine", label: "Quetine", family: "Quetine" },
  { id: "jaceline", label: "Jaceline", family: "Jaceline" },
  { id: "mallcity", label: "Mallcity", family: "Mallcity" },
  { id: "californication", label: "The Californication", family: "The Californication" },
] as const;

export type NotitieFont = (typeof NOTITIE_FONTS)[number]["id"];
export const DEFAULT_NOTITIE_FONT: NotitieFont = "bustone";

export function isNotitieFont(waarde: unknown): waarde is NotitieFont {
  return typeof waarde === "string" && NOTITIE_FONTS.some(font => font.id === waarde);
}

export function notitieFontLabel(id: unknown): string {
  return (NOTITIE_FONTS.find(font => font.id === id) ?? NOTITIE_FONTS[0]).label;
}

export function notitieFontFamilie(id: unknown): string {
  return `"${(NOTITIE_FONTS.find(font => font.id === id) ?? NOTITIE_FONTS[0]).family}"`;
}
