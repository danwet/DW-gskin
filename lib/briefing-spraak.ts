type SpraakStatus = "spreekt" | "klaar" | "fout" | "onbeschikbaar";
type Meld = (status: SpraakStatus) => void;

export function leesBriefing(tekst: string, desktop: boolean, meld: Meld): () => void {
  if (desktop) return leesOpMac(tekst, meld);
  const synth = window.speechSynthesis;
  const stemmen = synth?.getVoices().filter(stem => stem.localService && /^nl(?:[-_]|$)/i.test(stem.lang));
  // De browser kan een andere standaardstem tonen dan Lezen en spreken op macOS.
  const stem = stemmen?.find(stem => /^ellen(?:\s|$)/i.test(stem.name))
    ?? stemmen?.find(stem => stem.default)
    ?? stemmen?.find(stem => /^nl[-_]NL$/i.test(stem.lang))
    ?? stemmen?.[0];
  if (!stem) {
    queueMicrotask(() => meld("onbeschikbaar"));
    return () => {};
  }
  const bericht = new SpeechSynthesisUtterance(tekst);
  bericht.voice = stem;
  bericht.lang = stem.lang;
  const timer = window.setTimeout(() => {
    bericht.onerror = null;
    synth.cancel();
    meld("fout");
  }, 6000);
  bericht.onstart = () => { clearTimeout(timer); meld("spreekt"); };
  bericht.onend = () => { clearTimeout(timer); meld("klaar"); };
  bericht.onerror = () => { clearTimeout(timer); meld("fout"); };
  try { synth.speak(bericht); } catch { clearTimeout(timer); queueMicrotask(() => meld("fout")); }
  return () => {
    clearTimeout(timer);
    bericht.onstart = bericht.onend = bericht.onerror = null;
    synth.cancel();
  };
}

let vorigeStart = Promise.resolve();

function leesOpMac(tekst: string, meld: Meld): () => void {
  const id = crypto.randomUUID();
  const pad = "/native/briefing-spraak";
  const stuur = (opdracht: string, tekst?: string) => fetch(pad, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ opdracht, id, tekst }), keepalive: opdracht === "stop",
  }).then(async antwoord => {
    if (!antwoord.ok) throw new Error("Spraak niet bereikbaar");
    return (await antwoord.json()).status as SpraakStatus | "wacht";
  });
  let gestopt = false;
  let timer: number | undefined;
  let gemeld = false;
  const begin = vorigeStart.then(() => gestopt ? "klaar" as const : stuur("start", tekst));
  vorigeStart = begin.then(() => {}, () => {});
  const eindeWachten = performance.now() + 6000;
  const controleer = (status: Awaited<ReturnType<typeof stuur>>) => {
    if (gestopt) return;
    if (status === "spreekt" && !gemeld) { gemeld = true; meld(status); }
    if (status !== "wacht" && status !== "spreekt") { meld(status); return; }
    if (!gemeld && performance.now() > eindeWachten) {
      void stuur("stop").catch(() => {});
      meld("fout");
      return;
    }
    timer = window.setTimeout(() => void stuur("status").then(controleer, fout), 120);
  };
  const fout = () => { if (!gestopt) meld("fout"); };
  void begin.then(controleer, fout);
  return () => {
    gestopt = true;
    clearTimeout(timer);
    void begin.catch(() => {}).then(() => stuur("stop")).catch(() => {});
  };
}
