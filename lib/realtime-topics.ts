/**
 * Kanaalnamen en het gebeurtenis-type voor de live-sync tussen apparaten.
 * Bewust een eigen bestand zonder servercode: de browser importeert hieruit.
 */

/** Eén kanaal voor de inbox: elk apparaat van dezelfde gebruiker luistert mee. */
export const KANAAL_INBOX = "inbox";

/** Kanaal voor de persoonlijke taken (volgorde, afvinken, wijzigen). */
export const KANAAL_TAKEN = "taken";

/** Eén gebeurtenis: "er is iets veranderd, haal het opnieuw op". */
export const GEBEURTENIS = "gewijzigd";
