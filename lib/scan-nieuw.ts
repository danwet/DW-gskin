/** Evenement waarmee de menubalk het scanscherm laat weten dat er een nieuwe
 *  factuur begint; het scherm gooit dan de vorige, niet-opgeslagen scan weg. */
export const SCAN_NIEUW = "dw:scan-nieuw";

export function startNieuweScan() {
  window.dispatchEvent(new Event(SCAN_NIEUW));
}
