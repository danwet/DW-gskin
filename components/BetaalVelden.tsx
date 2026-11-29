"use client";

import { useState } from "react";
import { Modal } from "@/components/kit/modal";

/**
 * De betaalgegevens als losse velden met een kopieerknop per veld. In een
 * bank-app plak je per veld, niet alles in één keer, dus dit is het mobiele
 * alternatief voor de SEPA-QR op een groter scherm.
 */
export function BetaalVelden({
  open,
  onOpenChange,
  naam,
  iban,
  bedrag,
  kenmerk,
  betaalkenmerk,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  naam?: string | null;
  iban?: string | null;
  bedrag?: string | null;
  kenmerk?: string | null;
  betaalkenmerk?: string | null;
}) {
  const [gekopieerd, setGekopieerd] = useState<string | null>(null);

  const velden = [
    { id: "bedrag", label: "Bedrag", waarde: bedrag },
    { id: "naam", label: "Naam", waarde: naam },
    { id: "iban", label: "IBAN", waarde: iban },
    { id: "betaalkenmerk", label: "Betaalkenmerk", waarde: betaalkenmerk },
    { id: "kenmerk", label: "Kenmerk", waarde: kenmerk },
  ].filter((veld): veld is { id: string; label: string; waarde: string } => Boolean(veld.waarde));

  async function kopieer(id: string, waarde: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(waarde);
      } else {
        // De clipboard-API werkt alleen op https; op het LAN-adres niet.
        const veld = document.createElement("textarea");
        veld.value = waarde;
        veld.style.position = "fixed";
        veld.style.opacity = "0";
        document.body.appendChild(veld);
        veld.select();
        document.execCommand("copy");
        veld.remove();
      }
      setGekopieerd(id);
      window.setTimeout(() => setGekopieerd(null), 1600);
    } catch {
      // Kopiëren lukt niet: de waarde blijft leesbaar in beeld.
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Nu betalen"
      beschrijving={[naam, bedrag].filter(Boolean).join(" · ") || undefined}
      beschrijvingKlasse="t-meta text-center"
      // Alleen zo hoog als de velden nodig hebben.
      opInhoud
    >
      <div className="divide-y divide-[var(--line)] overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)]">
        {velden.map((veld) => (
          <div key={veld.id} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold tracking-[0.08em] text-[var(--muted)] uppercase">
                {veld.label}
              </p>
              <p className="mt-0.5 truncate text-[15px] font-medium text-[var(--ink)]">{veld.waarde}</p>
            </div>
            <button
              type="button"
              onClick={() => void kopieer(veld.id, veld.waarde)}
              aria-label={`Kopieer ${veld.label}`}
              title={`Kopieer ${veld.label}`}
              className="glass-chip focus-ring grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--ink)]"
            >
              {gekopieerd === veld.id ? <VinkjeIcoon /> : <KopieerIcoon />}
            </button>
          </div>
        ))}
      </div>
      <p className="mt-3 text-center text-[12px] leading-5 text-[var(--muted)]">
        Plak elk veld in je bank-app.
      </p>
    </Modal>
  );
}

function KopieerIcoon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M15 5.5A2.5 2.5 0 0 0 12.5 3H6a2.5 2.5 0 0 0-2.5 2.5V12A2.5 2.5 0 0 0 6 14.5" />
    </svg>
  );
}

function VinkjeIcoon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 12.5 4.5 4.5L19 7" />
    </svg>
  );
}
