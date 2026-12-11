"use client";

import { Modal } from "@/components/kit/modal";

export type TrailStep = { at: string; status: string; detail?: string };

/**
 * De bestelling in detail: de statussen die de order doorliep, oud naar nieuw,
 * met wat er in de update-mail stond. Voor een betaling of aankoop is dat één
 * stap; voor een pakketje de hele reis.
 */
export function BestellingDialog({
  titel,
  ondertitel,
  stappen,
  onClose,
}: {
  titel: string;
  ondertitel?: string;
  stappen: TrailStep[];
  onClose: () => void;
}) {
  const dotFor = (status: string): string => {
    const value = status.toLowerCase();
    if (/geleverd|bezorgd|afgeleverd/.test(value)) return "var(--dot-green)";
    if (/bevestig|besteld|order geplaatst|aangemaakt/.test(value)) return "var(--dot-blue)";
    if (/betaald/.test(value)) return "var(--dot-green)";
    return "var(--dot-orange)";
  };

  const datum = (iso: string): string => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
  };

  // Oud naar nieuw: het eerste wat er gebeurde staat bovenaan.
  const opVolgorde = [...stappen].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  return (
    <Modal
      open
      onOpenChange={(open) => !open && onClose()}
      title={titel}
      beschrijving={ondertitel}
      // Onder de titel uitgelijnd op het midden, net als de titel zelf.
      // Het bedrag onder de titel mag groot: dat is het eerste wat je zoekt.
      beschrijvingKlasse="text-center text-[15px] text-[var(--muted)]"
      // Afzender groter, de regel eronder (subject/ordernummer) klein.
      className="[&_h2]:!text-[28px] md:[&_h2]:!text-[32px]"
      // Alleen zo hoog als de inhoud: een order heeft vaak maar een paar regels.
      opInhoud
    >
      {opVolgorde.length === 0 ? (
        <p className="px-2 py-6 text-center text-[14px] text-[var(--muted)]">Nog geen updates ontvangen.</p>
      ) : (
        // Ruime zijmarges: een statusregel is nooit breed, zo staat het blok
        // onder de titel in het midden van de sheet.
        <div className="mx-[14%] mt-2 pb-[50px]">
          {opVolgorde.map((stap, index) => (
            <div key={`${stap.at}-${index}`} className="relative flex gap-3 pb-5 last:pb-0">
              {index < opVolgorde.length - 1 ? (
                <span aria-hidden className="absolute top-3 left-[3px] h-full w-px bg-[var(--line)]" />
              ) : null}
              <span
                aria-hidden
                className="relative z-10 mt-1.5 h-2 w-2 shrink-0 rounded-full"
                style={{ background: dotFor(stap.status) }}
              />
              <div className="min-w-0">
                {/* Op desktop iets groter, in lijn met het adres onder een
                    afspraak in de rechterzijbalk. */}
                <p className="text-[14px] font-medium text-[var(--ink)] md:text-[16px] md:font-semibold">
                  {stap.status}
                </p>
                {stap.detail ? (
                  <p className="mt-0.5 text-[13px] text-[var(--muted)] md:text-[14px]">{stap.detail}</p>
                ) : null}
                <p className="mt-0.5 text-[12px] text-[var(--faint)] md:text-[13px]">{datum(stap.at)}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
