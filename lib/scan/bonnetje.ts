export type BonnetjeRegel = { description: string; amount?: number };

export type BonnetjeGegevens = {
  bedrijfsnaam: string;
  adres: string;
  woonplaats: string;
  telefoon: string;
  datum: string;
  bonnummer: string;
  lines: BonnetjeRegel[];
  totaal: number | null;
  valuta: string;
  btw: number | null;
  pasnummer: string;
  betaalmethode: string;
};

export function leegBonnetje(): BonnetjeGegevens {
  return {
    bedrijfsnaam: "", adres: "", woonplaats: "", telefoon: "", datum: "",
    bonnummer: "", lines: [], totaal: null, valuta: "EUR", btw: null,
    pasnummer: "", betaalmethode: "",
  };
}
