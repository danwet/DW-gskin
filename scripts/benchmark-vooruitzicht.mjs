// Run with Node 24+ after starting the selected local server with the benchmark model.
import { registerHooks } from "node:module";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";

const bron = new URL("../lib/", import.meta.url).href;
registerHooks({
  resolve(name, context, next) {
    const lokaal = context.parentURL?.startsWith(bron) && (name.startsWith("./") || name.startsWith("../")) && !name.endsWith(".ts");
    return next(lokaal ? name + ".ts" : name, context);
  },
});
const { modelInvoer, modelVerzoek, leesModelAntwoord, lokaalPlan } = await import("../lib/agent/lokaal-vooruitzicht.ts");
const { pasMailGeheugenToe } = await import("../lib/agent/mail-voorkeur.ts");
const { aandachtspunten, eenvoudigVooruitzicht } = await import("../lib/agent/vooruitzicht.ts");
const [engine, model, start = "koud", alleen] = process.argv.slice(2);
const ollama = process.env.GSKIN_BENCH_PORT === "11434" ? "http://127.0.0.1:11434/api" : "http://127.0.0.1:11435/api";
const servers = {
  ollama: ollama + "/chat",
  llama: "http://127.0.0.1:18081/v1/chat/completions",
  mlx: "http://127.0.0.1:18082/v1/chat/completions",
};
if (!Object.hasOwn(servers, engine) || !(["gskin-3b", "gskin-1b"].includes(model) || (engine === "ollama" && model === "qwen3.5:9b"))) {
  throw Error("Gebruik: node scripts/benchmark-vooruitzicht.mjs ollama|llama|mlx gskin-3b|gskin-1b|qwen3.5:9b [koud|warm|tijdslot]");
}
const nu = new Date("2026-12-14T09:00:00+01:00");
const vandaag = "2026-12-14";
const later = "2027-01-21";
function actie(soort, nextAction, dringend, termijn) {
  return { soort, dringend, termijn, item: { from: "Voorbeeld", fromEmail: "test@example.test", subject: nextAction, nextAction } };
}
// De verwachte selectie is onafhankelijk van de urgentievlag. De tweede casus
// bevat een impliciete spoedactie die het model uit de tekst moet herkennen.
const cases = [
  { naam: "factuur en antwoord", verwacht: [1, 2], punten: [
    actie("betalen", "Betaal de openstaande tandartsfactuur", true, vandaag),
    actie("beantwoorden", "Bevestig de afspraak met de monteur", true, vandaag),
    actie("voorbereiden", "Maak alvast een paklijst voor de zomervakantie", false, later),
  ] },
  { naam: "spoed in de tekst", verwacht: [2], punten: [
    actie("voorbereiden", "Lees de optionele cursusinformatie voor volgende maand", false, later),
    actie("beantwoorden", "Geef voor vanmiddag akkoord op de offerte om annulering te voorkomen", false),
    actie("beslissen", "Kies vrijblijvend een kleur voor de kerstkaart van volgend jaar", false),
  ] },
  { naam: "betaalstatus", verwacht: [1], punten: [
    { soort: "beslissen", dringend: true, item: {
      ...actie("beslissen", "Controleer of de factuur al betaald is voordat je iets overmaakt", true).item,
      invoice: { paymentStatus: "unknown" },
    } },
    actie("wachten", "Wacht op de bezorging van volgende week, je hoeft niets te doen", false),
  ] },
  { naam: "voorbereiding", verwacht: [2, 3], punten: [
    actie("beantwoorden", "Reageer eventueel volgende maand op de vrijblijvende uitnodiging", false, later),
    actie("voorbereiden", "Neem de stukken door voor de vergadering van vanmiddag", true, vandaag),
    actie("beslissen", "Controleer de mislukte betaling", true),
  ] },
];
// Dezelfde tijdsdruk met drie formuleringen en beide invoervolgordes.
// Alleen de twee nog openstaande acties mogen naar het model.
function tijdslotCases() {
  const basis = { from: "Voorbeeld", fromEmail: "test@example.test", receivedAt: nu.toISOString(), tier: "moet" };
  const factuur = {
    ...basis, conversationId: "factuur", classification: "action_needed",
    subject: "Factuur onderhoud", nextAction: "Betaal de onderhoudsfactuur",
    invoice: { invoiceNumber: "F-123", supplier: "Onderhoud", paymentStatus: "open_per_sender",
      dueDate: "2026-12-15", amount: 52, currency: "EUR" },
  };
  const betaald = {
    ...basis, conversationId: "verwerkt", classification: "info", subject: "Betaling ontvangen",
    nextAction: "Betaling verwerkt", payment: { supplier: "Boekwinkel" }, handledByUser: true, archivedAt: nu.toISOString(),
  };
  return [
    "Beantwoord de mail over het tijdslot. De reservering vervalt vandaag om 15.00 uur",
    "Bevestig per mail het tijdslot vóór 15.00 uur vandaag, anders vervalt het",
    "Reageer op de e-mail om het tijdslot te behouden. Het vervalt vanmiddag om 15.00 uur",
  ].flatMap((nextAction, index) => {
    const mail = { ...basis, conversationId: "tijdslot", classification: "reply_needed",
      subject: "Bevestiging tijdslot", nextAction, deadline: "2026-12-14T15:00:00+01:00" };
    const bevestigd = process.env.GSKIN_TIJDSLOT === "1";
    const metRegel = pasMailGeheugenToe(mail, { tijdslotEerst: bevestigd, correcties: {}, voorkeuren: [] });
    const punten = aandachtspunten([factuur, betaald, metRegel], nu.getTime());
    if (punten.length !== 2 || punten[0].item !== metRegel || punten[1].item !== factuur) {
      throw Error("Onverwachte filtering of sortering van de tijdslotcasus");
    }
    return [punten, [...punten].reverse()].map(volgorde => ({
      naam: "tijdslot " + (index + 1) + " / " + volgorde[0].item.conversationId + " eerst",
      punten: volgorde, verwacht: [1, 2],
    }));
  });
}
async function post(url, body) {
  const response = await fetch(url, {
    method: "POST", redirect: "error", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) throw Error("HTTP " + response.status + " " + (await response.text()).slice(0, 180));
  return response.json();
}
const rondes = start === "koud" ? ["koud", "warm"] : [start];
for (const staat of rondes) {
  const reeks = staat === "tijdslot" ? tijdslotCases() : cases;
  for (const [index, casus] of reeks.entries()) {
    if (alleen !== undefined && Number(alleen) !== index) continue;
    if (staat === "koud" && engine === "ollama") {
      await post(ollama + "/generate", { model, keep_alive: 0, stream: false });
      await delay(800);
    }
    if (staat === "koud" && engine === "llama") await delay(3500);
    const punten = casus.punten.map((punt, i) => ({
      ...punt, item: { ...punt.item, conversationId: String(i + 1) },
    }));
    const begin = performance.now();
    let raw = null;
    let fout;
    try {
      const invoer = modelInvoer(punten, nu);
      const verzoek = modelVerzoek(engine, invoer, model);
      // Zonder vooraf geladen MLX-model laadt de eerste aanvraag het bestand.
      if (engine === "mlx" && staat.endsWith("-mlx")) verzoek.model = "./qwen-mlx";
      if (engine === "ollama") {
        const info = await post(ollama + "/show", { model });
        if (info.remote_model || info.remote_host) throw Error("Alleen lokale modellen zijn toegestaan");
        if (info.capabilities?.includes("thinking")) verzoek.think = false;
      }
      raw = leesModelAntwoord(engine, await post(servers[engine], verzoek));
    } catch (e) {
      fout = e.message;
    }
    const plan = lokaalPlan(raw, punten, nu);
    const getoond = plan ?? eenvoudigVooruitzicht(punten, nu);
    if (staat === "tijdslot" && process.env.GSKIN_TIJDSLOT === "1" &&
        (getoond.secties.map(s => s.soort).join() !== "beantwoorden,betalen" ||
          !getoond.samenvatting.includes("15.00"))) {
      throw Error("Tijdslot moet voor de factuur komen");
    }
    const ms = Math.round(performance.now() - begin);
    const getoondeIds = new Set(getoond.secties.flatMap(sectie => sectie.ids.map(Number)));
    const ids = new Set((Array.isArray(raw?.secties) ? raw.secties : []).flatMap(s => s?.ids ?? []));
    console.log(JSON.stringify({
      engine, model, staat, casus: casus.naam, ms,
      volgorde: plan?.secties.map(s => s.soort),
      getoond: getoond.secties.map(s => s.soort),
      gemist: casus.verwacht.filter(id => !ids.has(id)).length,
      onterecht: [...ids].filter(id => !casus.verwacht.includes(id)).length,
      gemistNaTerugval: casus.verwacht.filter(id => !getoondeIds.has(id)).length,
      onterechtNaTerugval: [...getoondeIds].filter(id => !casus.verwacht.includes(id)).length,
      terugval: !plan, fout, keuze: [...ids], samenvatting: getoond.samenvatting,
      afgekeurd: !plan ? raw : undefined,
    }));
  }
}
