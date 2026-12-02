"use client";

import { cn } from "@/lib/utils";

export type PlattePilOptie<T extends string> = {
  waarde: T;
  /** Kort label in de pil. */
  label: string;
  /** Klein getal achter het label. */
  badge?: string;
  /** Label voor smalle schermen; valt terug op `label`. */
  labelMobiel?: string;
  /** Teller voor smalle schermen; valt terug op `badge`. */
  badgeMobiel?: string;
  /** Nieuwe, ongelezen mail in deze categorie: een rood balletje voor het getal. */
  badgeAlert?: boolean;
};

/**
 * Eenvoudige platte pillen: één rij knoppen zonder glas of druppel. Alle keuzes
 * hebben een rustige ondergrond met grijze letters; de actieve is duidelijk
 * aanwezig met witte letters op een donkere pil.
 */
export function PlattePillen<T extends string>({
  opties,
  waarde,
  onChange,
  label = "Kies een optie",
  className,
}: {
  opties: readonly PlattePilOptie<T>[];
  waarde: T;
  onChange: (waarde: T) => void;
  label?: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        // Altijd één regel: op een smal scherm zijn de pillen iets compacter,
        // past het toch niet dan kun je de rij opzij schuiven.
        "flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:flex-wrap md:gap-2 md:overflow-visible md:pb-0",
        className,
      )}
    >
      {opties.map((optie) => {
        const actief = optie.waarde === waarde;
        const badge = optie.badgeMobiel ?? optie.badge;
        return (
          <button
            key={optie.waarde}
            type="button"
            role="tab"
            aria-selected={actief}
            onClick={() => onChange(optie.waarde)}
            data-actief={actief}
            className={cn(
              // Alleen op mobiel 5% kleiner dan de standaardmaat.
              "focus-ring flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] font-medium transition-colors max-md:[zoom:0.95] md:gap-1.5 md:px-3.5 md:py-1.5 md:text-[13px]",
              // Op mobiel staat de pillenrij op het glas van de kop: dan gebruik
              // je hetzelfde glas (pil-glas) in plaats van een eigen dekkende pil.
              "pil-glas",
              actief
                ? "text-[var(--ink)] max-md:text-[var(--pil-actief-ink)] md:bg-[var(--pil-actief)] md:text-[var(--pil-actief-ink)]"
                : "text-[var(--muted)] hover:text-[var(--ink)] md:bg-[var(--pil-rust)]",
            )}
          >
            <span className="max-md:hidden">{optie.label}</span>
            <span className="md:hidden">{optie.labelMobiel ?? optie.label}</span>
            {badge ? (
              <span
                className={cn(
                  "flex items-center gap-1 text-[12px] tabular-nums",
                  actief ? "text-white/65" : "text-[var(--faint)]",
                )}
              >
                {optie.badgeAlert ? (
                  <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--dot-red)]" />
                ) : null}
                {badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
