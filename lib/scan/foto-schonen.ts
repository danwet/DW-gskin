"use client";

/**
 * Foto's van een beeldscherm hebben last van moiré: die fijne strepen komen van
 * het raster van het scherm en de camera samen. Ze zijn voor een model lastig te
 * lezen. Daarom halen we ze er eerst uit: het beeld gaat twee keer door een
 * canvas, met een kleine blur en wat extra contrast. Verkleinen middelt de
 * strepen weg, het contrast houdt de letters scherp.
 *
 * Werkt volledig op het toestel zelf, dus er gaat geen extra verzoek heen en de
 * originele foto blijft ongemoeid.
 */
const MAX_ZIJDE = 1800;

export async function schoonFoto(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;

  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;

  try {
    const schaal = Math.min(1, MAX_ZIJDE / Math.max(bitmap.width, bitmap.height));
    const breedte = Math.max(1, Math.round(bitmap.width * schaal));
    const hoogte = Math.max(1, Math.round(bitmap.height * schaal));

    // Eerste stap: verkleinen met een lichte blur; dat middelt de strepen.
    const tussen = document.createElement("canvas");
    tussen.width = breedte;
    tussen.height = hoogte;
    const tussenCtx = tussen.getContext("2d");
    if (!tussenCtx) return file;
    probeerFilter(tussenCtx, "blur(1.2px)");

    // Tweede stap: nog eens halveren en terugvergroten geeft een gladder beeld
    // dan één keer verkleinen (hetzelfde idee als bij een camera-filter).
    const helft = document.createElement("canvas");
    helft.width = Math.max(1, Math.round(breedte / 2));
    helft.height = Math.max(1, Math.round(hoogte / 2));
    const helftCtx = helft.getContext("2d");
    if (!helftCtx) return file;
    helftCtx.imageSmoothingQuality = "high";
    tussenCtx.imageSmoothingQuality = "high";
    tussenCtx.drawImage(bitmap, 0, 0, breedte, hoogte);
    helftCtx.drawImage(tussen, 0, 0, helft.width, helft.height);

    // Laatste stap: terug naar de volle maat, met contrast erbij zodat de
    // letters niet zompig worden van het blurren.
    const doek = document.createElement("canvas");
    doek.width = breedte;
    doek.height = hoogte;
    const ctx = doek.getContext("2d");
    if (!ctx) return file;
    ctx.imageSmoothingQuality = "high";
    probeerFilter(ctx, "contrast(1.35) brightness(1.04)");
    ctx.drawImage(helft, 0, 0, breedte, hoogte);

    const blob = await new Promise<Blob | null>((res) => doek.toBlob((b) => res(b), "image/jpeg", 0.9));
    if (!blob) return file;

    const naam = file.name.replace(/\.[^.]+$/, "") || "factuur";
    return new File([blob], `${naam}-schoon.jpg`, { type: "image/jpeg" });
  } finally {
    bitmap.close?.();
  }
}

/** `ctx.filter` bestaat niet overal; zonder filter slaan we die stap over. */
function probeerFilter(ctx: CanvasRenderingContext2D, filter: string) {
  try {
    ctx.filter = filter;
  } catch {
    // Oudere browsers: gewoon zonder filter tekenen.
  }
}
