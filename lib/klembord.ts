export async function kopieerTekst(tekst: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(tekst);
    return;
  }

  // De clipboard-API is niet beschikbaar op een onbeveiligd LAN-adres.
  const actief = document.activeElement;
  const veld = document.createElement("textarea");
  veld.value = tekst;
  veld.readOnly = true;
  veld.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  document.body.appendChild(veld);
  try {
    veld.select();
    if (!document.execCommand("copy")) throw new Error("Kopiëren mislukt");
  } finally {
    veld.remove();
    if (actief instanceof HTMLElement) actief.focus({ preventScroll: true });
  }
}
