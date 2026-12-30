/** Only the fully zoomed-out, unobstructed idle globe gets a flat sky. */
export const STARTWERELD_HOOGTE=10_800_000;
export const WERELDRUST_HOOGTE=STARTWERELD_HOOGTE-100_000;
export function wereldRust({hoogte,actief,zichtbaar,afgedekt}:{hoogte:number;actief:boolean;zichtbaar:boolean;afgedekt:boolean}):boolean{
 return !actief&&zichtbaar&&!afgedekt&&Number.isFinite(hoogte)&&hoogte>=WERELDRUST_HOOGTE;
}
/** Matches the existing luminance-filtered map paper, not the globe itself.
 * Street map light uses multiply/white, dark uses inverted white/screen.
 * Satellite light inverts black to a near-white paper; dark stays charcoal. */
export function wereldRustRuimte(laag:'kaart'|'satelliet',donker:boolean):string{
 return laag==='kaart'?'#ffffff':donker?'#202020':'#000000';
}
