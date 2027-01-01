// Deterministic verification of the mail-agent logic, independent of the web
// server and any API key. Run with: npm run agent:verify
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.TZ = "Europe/Amsterdam";

// The app uses extensionless TS imports (Next resolves them); Node's direct TS
// runner needs the .ts extension, so map relative imports before loading.
const projectRoot = new URL("../", import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL ?? "";
    const hasExtension = /\.[a-zA-Z0-9]+$/.test(specifier);
    if (
      parent.startsWith(projectRoot) && !parent.includes("/node_modules/") &&
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !hasExtension
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const { komendeActies } = await import("../lib/agent/komende-acties.ts");
{
  const nu=new Date("2026-12-12T12:00:00+01:00");
  const boete={from:"CJIB",subject:"Boete",classification:"action_needed",nextAction:"Betaal factuur",
    conversationId:"boete",invoice:{supplier:"CJIB",invoiceNumber:"TEST",dueDate:"2027-01-03",amount:449,currency:"EUR",paymentStatus:"open_per_sender"}};
  const { magIncassoArchiveren, maakIncassogegevens, recenteIncassos, isFactuurmail, meldtIncasso, normaliseerIncasso, incassoDatum, incassoDatumUitMail, incassoFeitenUitMail } = await import("../lib/agent/incasso.ts");
  const shaveMail = "Shave Energy: Je maandfactuur voor je kleinverbruik aansluiting(en) staat klaar! Factuurnummer 26145214 Factuurdatum 15-12-2026. Het verschuldigde bedrag wordt binnen 14 dagen automatisch afgeschreven middels een automatische incasso.";
  assert.equal(isFactuurmail(shaveMail), true, "maandfactuur blijft een factuur");
  assert.equal(meldtIncasso(shaveMail), true, "incasso-taalkennis blijft losstaan");
  const hersteldeShave = normaliseerIncasso({ ...boete, conversationId: "shave", from: "Shave Energy",
    subject: shaveMail, invoice: { ...boete.invoice, invoiceNumber: "26145214", amount: 844.24,
      paymentAdvice: "Wordt automatisch geïncasseerd", paymentStatus: "unknown" },
    classification: "waiting", nextAction: "Incasso", incasso: true, incassoDate: "2026-12-29",
    archivedAt: "2026-12-15T03:16:14.982Z" });
  assert.equal(hersteldeShave.incasso, undefined, "factuur wordt geen incasso");
  assert.equal(hersteldeShave.classification, "action_needed");
  assert.match(hersteldeShave.nextAction, /^Betaal /);
  assert.equal(hersteldeShave.archivedAt, undefined, "onterecht automatisch gearchiveerde factuur komt terug");
  const bankIncasso = "Automatische incasso op je Knab Betaalrekening. We hebben een periodieke incasso-opdracht ontvangen voor je rekening eindigend op 682, deze zal op 16-12-2026 worden uitgevoerd. Gepland op datum: 16-12-2026.";
  assert.equal(isFactuurmail(bankIncasso), false, "bank-incassomelding is geen factuur");
  assert.equal(meldtIncasso(bankIncasso), true);
  assert.equal(normaliseerIncasso({ ...boete, conversationId: "knab-incasso", subject: bankIncasso,
    invoice: undefined, classification: "waiting", nextAction: "Geen actie" }).incasso, true, "zuivere incassomelding blijft incasso");
  assert.equal(incassoDatum("17-12-2026"), "2026-12-17", "dd-mm-jjjj wordt gelezen");
  assert.equal(incassoDatum("17 december 2026"), "2026-12-17", "maandnaam wordt gelezen");
  assert.equal(incassoDatumUitMail(bankIncasso), "2026-12-16", "Knab-datum wordt uit de mail gehaald");
  const bankOpenAI = "Beste Daniel, We hebben een periodieke incasso-opdracht ontvangen voor je rekening eindigend op 682, deze zal op 17-12-2026 worden uitgevoerd. Details van de incasso. Bedrag: € 23,00. Naar naam: OpenAI Ireland Limited. Omschrijving: OPENAI .CHATGPT SUBSCR. Gepland op datum: 17-12-2026.";
  assert.deepEqual(incassoFeitenUitMail(bankOpenAI), { datum: "2026-12-17", leverancier: "OpenAI Ireland Limited", bedrag: 23, valuta: "EUR" });
  const { buildAssessment } = await import("../lib/agent/build.ts");
  const bankDraft = { classification: "waiting", category: "admin", shortSubject: "Incasso OpenAI ChatGPT €23,00", tier: "mag", viaModel: true,
    nextAction: "Geen actie", priorityReason: "Incasso wordt morgen uitgevoerd", deadline: null, senderSays: "De incasso wordt op 17-12-2026 uitgevoerd",
    possibleConsequence: null, impact: "OpenAI-incasso van €23,00 wordt uitgevoerd", preparedAction: "Geen actie", draftReply: null, invoice: null };
  const bankAssessment = normaliseerIncasso(buildAssessment([{ id: "knab-openai", from: "Knab", fromEmail: "info@service.knab.nl",
    subject: "Automatische incasso op je Knab Betaalrekening", snippet: bankOpenAI, body: bankOpenAI, receivedAt: "2026-12-16T02:42:41+00:00" }],
    bankDraft, new Date("2026-12-16T03:00:00Z"), "gmail"));
  assert.equal(bankAssessment.incassoDate, "2026-12-17", "incassodatum in assessment");
  assert.equal(bankAssessment.invoice?.supplier, "OpenAI Ireland Limited");
  assert.equal(bankAssessment.invoice?.amount, 23);
  assert.equal(bankAssessment.invoice?.currency, "EUR");
  assert.equal(bankAssessment.invoice?.dueDate, "2026-12-17");
  const bankNu = new Date("2026-12-16T12:00:00+01:00");
  assert.equal(komendeActies([bankAssessment], bankNu).length, 1, "Knab-incasso staat op de tijdlijn");
  assert.equal(recenteIncassos([bankAssessment], [], bankNu).length, 1, "Knab-incasso staat onder Up to date");
  const incasso = { ...boete, from:"Fictieve telecom", subject:"Geplande incasso", classification:"waiting",
    nextAction:"Incasso", incasso:true, incassoDate:"2026-12-20", receivedAt:nu.toISOString(),
    invoice:{supplier:"Fictieve telecom",invoiceNumber:"100",amount:49.34,currency:"EUR"},
  };
  assert.equal(magIncassoArchiveren(incasso),true);
  assert.equal(magIncassoArchiveren({...incasso,subject:"Incasso mislukt"}),false);
  assert.equal(magIncassoArchiveren({...incasso,focusCorrectie:"moet"}),false);
  assert.equal(magIncassoArchiveren({...incasso,incassoDate:undefined}),false);
  const geplandeRij = komendeActies([{...incasso,archivedAt:nu.toISOString()}],nu);
  assert.equal(geplandeRij[0].titel,"Incasso Fictieve telecom");
  assert.equal(geplandeRij[0].dag,"2026-12-20");
  assert.deepEqual(komendeActies([{...incasso,archivedAt:nu.toISOString(),paidAt:nu.toISOString()}],nu),[]);
  const gearchiveerd = {...incasso, archivedAt:nu.toISOString(), handledAt:nu.toISOString(), handledByUser:true};
  assert.equal(komendeActies([gearchiveerd],nu).length,1);
  const verwijderd = [{conversationId:incasso.conversationId, from:incasso.from, subject:incasso.subject,
    at:nu.toISOString(), incasso:maakIncassogegevens(gearchiveerd,nu.toISOString())}];
  assert.equal(recenteIncassos([gearchiveerd],[],new Date(nu.getTime()+86_399_999)).length,1);
  assert.equal(recenteIncassos([],verwijderd,new Date(nu.getTime()+86_400_000)).length,0);
  assert.equal(recenteIncassos([],verwijderd,nu).length,1);
  assert.equal(komendeActies([gearchiveerd],nu,verwijderd).length,1);
  const incassodag = komendeActies([],new Date("2026-12-20T23:59:59+01:00"),verwijderd);
  assert.equal(incassodag[0].dagen,0);
  assert.equal(incassodag[0].bronVerwijderd,true);
  assert.equal(komendeActies([],new Date("2026-12-21T00:00:00+01:00"),verwijderd).length,0);
  const tandarts = { ...boete, conversationId: "tandarts", from: "Tandarts Test",
    invoice: { ...boete.invoice, supplier: "Tandarts Test", dueDate: "2026-12-15" } };
  const vervaldag = new Date("2026-12-15T12:00:00+01:00");
  const teLaat = new Date("2026-12-17T12:00:00+01:00");
  assert.equal(komendeActies([tandarts], vervaldag)[0].dagen, 0);
  const [verlopen, toekomstige] = komendeActies([boete, tandarts], teLaat);
  assert.equal(verlopen.dag, "2026-12-15");
  assert.equal(verlopen.dagen, -2);
  assert.equal(toekomstige.dag, "2027-01-03");
  for (const status of [{ focusCorrectie: "mag" }, { paidAt: teLaat.toISOString() },
    { handledByUser: true }, { archivedAt: teLaat.toISOString() }]) {
    assert.equal(komendeActies([{ ...tandarts, ...status }], teLaat).length, 0);
  }
  const premie={from:"Test",subject:"Polis",classification:"action_needed",nextAction:"Bekijk premie",deadline:"2026-12-31",focusCorrectie:"mag"};
  const items=Array.from({length:14},(_,i)=>({...premie,conversationId:"test"+i}));
  const reeks=komendeActies([...items,boete],nu);
  assert.equal(reeks.length,15);
  assert.equal(reeks.at(-1).dagen,22);
  assert.equal(reeks.at(-1).titel,"Betaal CJIB-boete");
  assert.match(reeks.at(-1).bedrag,/449/);
  assert.deepEqual(komendeActies([boete,{...boete,invoice:{...boete.invoice,paymentStatus:"paid_confirmed"}},
    {...premie,deadlineIsEstimate:true},{...premie,handledByUser:true},{...premie,deadline:null},
    {...premie,deadline:"2026-11-30"}],nu),[]);
  // Sinds 19 december blijft een actie op haar uiterste dag zichtbaar, ook in Mag.
  const premieVandaag=komendeActies([{...premie,conversationId:"premie-vandaag",deadline:"2026-12-12"}],nu);
  assert.equal(premieVandaag.length,1);
  assert.equal(premieVandaag[0].dagen,0);
  assert.equal(premieVandaag[0].titel,"Bekijk premie");
  assert.equal(komendeActies([{...premie,conversationId:"premie-vandaag",deadline:"2026-12-12"}],new Date("2026-12-13T00:00:00+01:00")).length,0);
}

{
  const {abonnementen,recenteVideos}=await import("../lib/youtube.ts");
  const {recenteFocus}=await import("../lib/youtube-leren.ts");
  const vorig=globalThis.fetch;
  try {
    globalThis.fetch=async (url,opts)=>{
      url=new URL(url);
      if(url.hostname==="www.youtube.com") {
        const kanaal=url.searchParams.get("channel_id");
        return new Response(`<feed><entry><yt:videoId>12345678901</yt:videoId><published>2026-12-10T10:00:00+00:00</published></entry><entry><yt:videoId>12345678902</yt:videoId><published>2026-12-11T10:00:00+00:00</published></entry></feed>`,{headers:{"content-type":"application/xml"}});
      }
      assert.equal(opts.headers.Authorization,"Bearer test");
      const pad=url.pathname.split("/").pop();
      const volgende=url.searchParams.get("pageToken");
      if(pad==="subscriptions") return Response.json({items:[{snippet:{title:"Test",resourceId:{channelId:volgende||"een"}}}],nextPageToken:volgende?undefined:"twee"});
      return Response.json({items:["12345678901","12345678902"].map((id,i)=>({id,snippet:{title:"Test",channelTitle:"Test"},status:{privacyStatus:"public",embeddable:!i}}))});
    };
    assert.deepEqual((await abonnementen("test")).map(k=>k.id),["een","twee"]);
    assert.deepEqual((await recenteVideos("test",["een"])).map(a=>a.youtube),["12345678901"]);
    const items=[{youtube:"a",titel:"Oud",bron:"Kanaal",datum:3},{youtube:"b",titel:"Nieuw",bron:"Kanaal",datum:2},{youtube:"c",titel:"Nieuw 2",bron:"Kanaal",datum:1}];
    assert.deepEqual(recenteFocus(items,[],new Set(["a"])).map(v=>v.youtube),["a","b","c"]);
  } finally {globalThis.fetch=vorig}
}
const { buildAssessment, groupByConversation } = await import("../lib/agent/build.ts");
const { ruleAssessForTests } = await import("../lib/agent/classify.ts");
const { buildFixtureMessages } = await import("../lib/agent/fixtures.ts");
const store = await import("../lib/agent/store.ts");
const { urgencyFor } = await import("../lib/agent/urgency.ts");
const { runMailAgentOnMessages } = await import("../lib/agent/pipeline.ts");

const { mailGeheugenSchema, pasMailGeheugenToe, voorkeurenprofiel } = await import("../lib/agent/mail-voorkeur.ts");
const { cardTier } = await import("../lib/agent/focus-tab.ts");
const { betaalGroepen, voorsteActieIds, aandachtspunten, eenvoudigVooruitzicht, valideerVooruitzicht } = await import("../lib/agent/vooruitzicht.ts");

const dir = await mkdtemp(path.join(tmpdir(), "dw-agent-"));
store.setAgentStoreDirectoryForTests(dir);

const now = new Date("2026-11-20T09:00:00.000Z");
const nowPlus1 = new Date(now.getTime() + 24 * 3600 * 1000);

function assess(messages) {
  const grouped = groupByConversation(messages);
  const updates = [];
  for (const conversation of grouped.values()) {
    updates.push(buildAssessment(conversation, ruleAssessForTests(conversation), now));
  }
  return updates;
}

function byId(items) {
  return Object.fromEntries(items.map((item) => [item.conversationId, item]));
}

try {
  await store.resetAgentStore();

  // --- Run 1 (stage 1: invoice without reminder) ---
  await store.upsertAssessments(assess(buildFixtureMessages(now, 1)));
  let items = await store.readAssessments();
  assert.equal(items.length, 14, "one card per conversation");

  let map = byId(items);
  assert.equal(map["thread-inv-100"].invoice.paymentStatus, "unknown", "invoice without proof is unknown");
  assert.equal(map["thread-inv-205"].invoice.paymentStatus, "unknown");
  assert.equal(map["thread-inv-030"].invoice.paymentStatus, "open_per_sender", "explicit reminder is open");
  assert.equal(map["thread-reply-1"].classification, "reply_needed", "reply request is an action item");
  assert.equal(map["thread-info-1"].classification, "info");
  assert.equal(map["thread-wait-1"].classification, "waiting");
  assert.equal(map["thread-inv-100"].invoice.amount, 120, "amount extracted");
  assert.match(map["thread-inv-100"].invoice.dueDate, /^\d{4}-\d{2}-\d{2}$/, "due date extracted");

  // --- Unsubscribe detection (no network performed during detection) ---
  assert.equal(map["thread-nl-oc"].unsubscribe?.kind, "one-click", "List-Unsubscribe + One-Click is detected");
  assert.equal(map["thread-nl-manual"].unsubscribe?.kind, "manual", "manual HTTPS link is detected");
  assert.equal(map["thread-nl-mailto"].unsubscribe?.kind, "mailto", "mailto-only fallback is detected");
  assert.equal(map["thread-nl-invalid"].unsubscribe, undefined, "invalid destination is dropped");
  assert.equal(map["thread-inv-100"].unsubscribe, undefined, "invoice has no unsubscribe action");

  // --- Urgency: de uiterste betaaldatum bepaalt de band ---
  // < 3 dagen rood, 3 t/m 10 dagen oranje, daarboven blauw.
  const inv100 = map["thread-inv-100"];
  assert.equal(urgencyFor(inv100, now, "Europe/Amsterdam").tone, "red", "factuur die morgen moet is rood");
  assert.equal(urgencyFor(inv100, nowPlus1, "Europe/Amsterdam").tone, "red");
  const overDagen = (dagen) => {
    const d = new Date(now.getTime() + dagen * 24 * 3600 * 1000);
    return d.toLocaleDateString("sv-SE");
  };
  // De losse deadline uit de mail moet leeg, anders wint die van de factuurdatum.
  const metVervaldatum = (dagen) => ({
    ...inv100,
    deadline: null,
    invoice: { ...inv100.invoice, dueDate: overDagen(dagen) },
  });
  assert.equal(urgencyFor(metVervaldatum(5), now, "Europe/Amsterdam").tone, "orange", "5 dagen is oranje");
  assert.equal(urgencyFor(metVervaldatum(20), now, "Europe/Amsterdam").tone, "blue", "20 dagen is blauw");
  assert.match(urgencyFor(metVervaldatum(20), now, "Europe/Amsterdam").label, /^In \d+ dagen$/);
  assert.equal(urgencyFor(map["thread-info-1"], now, "Europe/Amsterdam").tone, "blue", "info mail reads as information");
  assert.equal(urgencyFor(map["thread-inv-030"], now, "Europe/Amsterdam").tone, "red", "overdue invoice is red");

  // --- Run 2 (same messages): no duplicate cards ---
  await store.upsertAssessments(assess(buildFixtureMessages(now, 1)));
  items = await store.readAssessments();
  assert.equal(items.length, 14, "second run adds no duplicate cards");

  // --- Manual handled survives a re-run ---
  await store.markHandled("thread-inv-100", true);
  await store.upsertAssessments(assess(buildFixtureMessages(now, 1)));
  map = byId(await store.readAssessments());
  assert.equal(map["thread-inv-100"].handledByUser, true, "handled choice survives re-run");
  assert.ok(!map["thread-inv-100"].needsAttention, "same message does not re-flag");

  // --- Stage 2: reminder updates the existing card ---
  await store.upsertAssessments(assess(buildFixtureMessages(now, 2)));
  items = await store.readAssessments();
  assert.equal(items.length, 14, "reminder updates the existing card instead of adding one");
  map = byId(items);
  const reminded = map["thread-inv-100"];
  assert.equal(reminded.invoice.paymentStatus, "open_per_sender");
  assert.ok(reminded.consequence?.senderSays?.toLowerCase().includes("incasso"), "shows what the sender says");
  // Een nieuw bericht maakt de eerdere afhandeling ongeldig: de kaart moet
  // terug in de lijst, anders blijft een nieuwe reactie onzichtbaar.
  assert.notEqual(reminded.handledByUser, true, "a new message reopens the card");
  assert.equal(reminded.needsAttention, true, "new message flags attention again");

  // --- Incremental classification: only new mail reaches the model ---
  await store.resetAgentStore();
  const firstRun = await runMailAgentOnMessages(buildFixtureMessages(now, 1), "fixtures", now);
  assert.equal(firstRun.processed, 14, "first run classifies everything");
  const secondRun = await runMailAgentOnMessages(buildFixtureMessages(now, 1), "fixtures", now);
  assert.equal(secondRun.processed, 0, "unchanged mail is not re-classified");
  assert.equal(secondRun.skipped, 14, "all conversations are skipped");
  const bumpedRun = await runMailAgentOnMessages(buildFixtureMessages(now, 2), "fixtures", now);
  assert.equal(bumpedRun.processed, 1, "only the thread with a new message is re-classified");
  assert.equal(bumpedRun.skipped, 13, "the remaining conversations are skipped");

  // --- A failed classification must not wipe prior assessments ---
  const before = await store.readAssessments();
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-invalid";
  globalThis.fetch = async () => {
    throw new Error("simulated network failure");
  };
  const { classifyConversation } = await import("../lib/agent/classify.ts");
  // A failed model call now falls back to the deterministic classifier instead
  // of throwing, so the import never stalls on a bad model response.
  const fallback = await classifyConversation(buildFixtureMessages(now, 1).slice(0, 1));
  assert.ok(fallback && typeof fallback === "object" && typeof fallback.classification === "string", "failed model call falls back to the rule classifier");
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = originalKey;
  assert.deepEqual(await store.readAssessments(), before, "failed model call preserves assessments");

  // --- Verwijderen: alleen op verzoek, met een regel in Verwerkt ---
  const voorVerwijderen = await store.readAssessments();
  const doel = voorVerwijderen[0];
  const zonderVlag = await store.removeAssessments([doel.conversationId]);
  assert.ok(zonderVlag === undefined, "removeAssessments weigert zonder gebruikersactie");
  assert.equal((await store.readAssessments()).length, voorVerwijderen.length, "zonder vlag blijft de kaart staan");
  await store.applyArchiveCleanup({
    conversationId: doel.conversationId,
    action: "trash",
    messageIds: [doel.sourceMessageId ?? doel.conversationId],
  });
  const na = await store.readAssessments();
  assert.equal(na.length, voorVerwijderen.length - 1, "verwijderen haalt de kaart weg");
  const archief = await store.readDeletedMails();
  assert.ok(archief.some((regel) => regel.conversationId === doel.conversationId), "verwijderde mail staat in de administratie");
  const regel = archief.find((rij) => rij.conversationId === doel.conversationId);
  assert.ok(regel.from.length >= 0 && typeof regel.at === "string", "administratie heeft afzender en datum");
  assert.equal((await store.readDeletedMails())[0].conversationId, regel.conversationId, "nieuwste verwijdering staat bovenaan");

  const geplandeTelecom = { ...doel, conversationId:"incasso-verwijderd", sourceMessageId:"incasso-bron", from:"Fictieve telecom",
    subject:"Automatische incasso", body:"Privétekst die niet bewaard hoort te blijven", receivedAt:new Date().toISOString(),
    classification:"waiting", nextAction:"Incasso", incasso:true, incassoDate:"2027-01-20",
    invoice:{supplier:"Fictieve telecom",invoiceNumber:"100",dueDate:"2027-01-20",amount:49.34,currency:"EUR",
      paymentStatus:"unknown",paymentAdvice:"Automatische incasso op 20 januari 2027"} };
  await store.upsertAssessments([geplandeTelecom]);
  await store.applyArchiveCleanup({conversationId:geplandeTelecom.conversationId, action:"trash", messageIds:[geplandeTelecom.sourceMessageId]});
  const verwijderdTelecom = (await store.readDeletedMails()).find(rij=>rij.conversationId===geplandeTelecom.conversationId);
  assert.equal(verwijderdTelecom.incasso.bedrag,49.34);
  assert.equal(verwijderdTelecom.incasso.datum,"2027-01-20");
  assert.doesNotMatch(JSON.stringify(verwijderdTelecom),/Privétekst/);
  assert.equal(await store.readAssessment(geplandeTelecom.conversationId),null);
  const testbestand = path.join(dir,"state.json");
  const oudereStaat = JSON.parse(await readFile(testbestand,"utf8"));
  delete oudereStaat.verwijderd[geplandeTelecom.conversationId].incasso;
  await writeFile(testbestand,JSON.stringify(oudereStaat));
  const hersteld = (await store.readDeletedMails()).find(rij=>rij.conversationId===geplandeTelecom.conversationId);
  assert.equal(hersteld.incasso?.bedrag,49.34);
  assert.equal(JSON.parse(await readFile(testbestand,"utf8")).verwijderd[geplandeTelecom.conversationId].incasso.datum,"2027-01-20");
  await store.restoreAssessment(geplandeTelecom);
  assert.ok(!(await store.readDeletedMails()).some(rij=>rij.conversationId===geplandeTelecom.conversationId));

  // --- Kwaliteitscontrole: te lange namen en ontbrekende titels repareren ---
  const { controleerKaarten } = await import("../lib/agent/kwaliteit.ts");
  const eerste = (await store.readAssessments())[0];
  await store.upsertAssessments([
    {
      ...eerste,
      conversationId: "test-kwaliteit",
      from: "J.E. Huurdeman, tandarts mw. J.P. Moransard, tandarts",
      subject: "Factuur 88540/1995",
      shortSubject: undefined,
      source: "scan",
    },
  ]);
  const verslag = await controleerKaarten();
  assert.ok(verslag.gerepareerd >= 1, "kwaliteitscontrole repareert kaarten");
  const gerepareerd = (await store.readAssessments()).find((item) => item.conversationId === "test-kwaliteit");
  assert.ok(gerepareerd && gerepareerd.from.length <= 42, "lange afzender wordt ingekort");
  assert.equal(gerepareerd.from, "J.E. Huurdeman, tandarts", "inkorten houdt de praktijk en de rol");
  assert.ok(gerepareerd.shortSubject && gerepareerd.shortSubject.length <= 60, "korte titel wordt aangevuld");

  // --- Gskin 2.0: vaste voorkeuren, status en toegestane OpenUI-onderdelen ---
  const openFactuur = map["thread-inv-030"];
  const antwoord = map["thread-reply-1"];
  const bevestiging = {
    ...openFactuur, invoice: undefined, classification: "info", subject: "Betaling ontvangen",
    payment: { supplier: openFactuur.from }, conversationId: "ontvangst-1", sourceMessageId: "receipt-1",
  };
  const geheugen = {
    voorkeuren: [{ id: "fixture-ontvangst", soort: "betaalbevestiging", afzender: bevestiging.fromEmail.toLowerCase(), keuze: "hoeft_niet" }],
    correcties: { "ontvangst-1": { bericht: "receipt-1", keuze: "hoeft_niet" } },
  };
  const herbeoordeeld = { ...bevestiging, classification: "action_needed", tier: "moet" };
  assert.equal(cardTier(pasMailGeheugenToe(herbeoordeeld, geheugen), now.getTime()), "info");
  const vergelijkbaar = { ...herbeoordeeld, conversationId: "ontvangst-2", sourceMessageId: "receipt-2" };
  assert.match(pasMailGeheugenToe(vergelijkbaar, geheugen).focusUitleg, /je voorkeur/);
  const mislukt = { ...vergelijkbaar, subject: "Update over je account", payment: undefined, body: "Je betaling is helaas niet verwerkt." };
  assert.equal(cardTier(pasMailGeheugenToe(mislukt, geheugen), now.getTime()), "urgent");
  assert.equal(aandachtspunten([pasMailGeheugenToe(mislukt, geheugen)], now.getTime())[0]?.soort, "beslissen");
  const opvolging = { ...openFactuur, conversationId: "bevestigd", invoice: { ...openFactuur.invoice, paymentStatus: "paid_confirmed" } };
  const punten = aandachtspunten([openFactuur, antwoord], now.getTime());
  const overzicht = eenvoudigVooruitzicht(punten);
  assert.deepEqual(new Set(overzicht.secties.map(s => s.soort)), new Set(["betalen", "beantwoorden"]));
  assert.equal(aandachtspunten([openFactuur, opvolging, antwoord], now.getTime()).some(p => p.soort === "betalen"), false);
  assert.equal(eenvoudigVooruitzicht(aandachtspunten([bevestiging, opvolging], now.getTime())), null);
  assert.deepEqual(valideerVooruitzicht(overzicht, punten), overzicht);
  assert.equal(valideerVooruitzicht({ ...overzicht, secties: [{ soort: "VerzendEmail", ids: [openFactuur.conversationId] }] }, punten), null);
  assert.equal(valideerVooruitzicht({ ...overzicht, secties: [{ soort: "betalen", ids: ["onbekend"] }] }, punten), null);

  // Alleen fictieve acties en een nagebootste Ollama-API, ook bij een lokaal draaiend model.
  const { vraagLokaal, modelVerzoek, lokaalPlan, modelInvoer } = await import("../lib/agent/lokaal-vooruitzicht.ts");
  const proef = [
    { item: antwoord, soort: "beantwoorden", dringend: false },
    { item: openFactuur, soort: "betalen", dringend: true, termijn: "2026-12-15" },
    { item: { ...antwoord, conversationId: "optioneel" }, soort: "voorbereiden", dringend: false },
  ];
  const klok = new Date("2026-12-14T10:00:00+01:00");
  // Oud account, nieuwe keuze en herladen uit dezelfde JSON-rij.
  const oudProfiel = { ...geheugen, tijdslotEerst: true, extraGegeven: "bewaard" };
  assert.deepEqual(voorkeurenprofiel(mailGeheugenSchema.parse(oudProfiel)),
    { tijdslotEerst: true, zelfDeclareren: false, bundelFacturen: false });
  const bewaard = mailGeheugenSchema.parse(JSON.parse(JSON.stringify({
    ...mailGeheugenSchema.parse(oudProfiel), zelfDeclareren: true, bundelFacturen: true,
  })));
  assert.deepEqual(bewaard.voorkeuren, geheugen.voorkeuren);
  assert.deepEqual(bewaard.correcties, geheugen.correcties);
  assert.equal(bewaard.extraGegeven, "bewaard");
  const profiel = voorkeurenprofiel(bewaard);
  const tweedeFactuur = (id, patch) => ({ ...openFactuur, conversationId: id,
    invoice: { ...openFactuur.invoice, invoiceNumber: id, paymentStatus: "open_per_sender",
      dueDate: "2026-12-15", amount: 25, currency: "EUR", iban: "NL91ABNA0417164300", reference: id, ...patch } });
  const facturen = [
    tweedeFactuur("a", { amount: 50 }), tweedeFactuur("b", { amount: 75 }),
    tweedeFactuur("andere-dag", { dueDate: "2026-12-16" }),
    tweedeFactuur("andere-valuta", { currency: "USD" }),
    tweedeFactuur("andere-leverancier", { supplier: "Andere leverancier" }),
    tweedeFactuur("betaald", { paymentStatus: "paid_confirmed" }),
  ];
  const { dagActies, dagContext, dagBriefing, dagMededelingen } = await import("../lib/agent/dagbriefing.ts");
  const zaterdag = new Date("2026-12-12T12:00:00+01:00");
  const vandaagActief = dagActies([
    ...facturen.slice(0,2), tweedeFactuur("boete", { dueDate:"2027-01-03", amount:449 }),
    // Een premiebeslissing is geen antwoordverzoek; dat blijft wel Moet, ongeacht een verre deadline.
    { ...antwoord, conversationId:"premie", classification:"action_needed", tier:"mag", draftReply:null,
      subject:"Premieoverzicht", shortSubject:"Premieoverzicht", deadline:"2026-12-31", nextAction:"Beoordeel premie" },
  ], zaterdag.getTime(), profiel);
  assert.deepEqual(vandaagActief.map(p => p.item.conversationId).sort(), ["a","b"]);
  assert.equal(cardTier({...antwoord,deadline:"2026-12-31"},zaterdag.getTime()),"urgent", "een echt antwoordverzoek blijft Moet");
  const muziekteam = { id:"muziekteam-13",title:"Spelen muziekteam",hour:8,minute:45 };
  const hans = { id:"herdenking",title:"Hans overleden (2003)",hour:18,minute:5,recurring:true };
  const dag = dagContext([], [hans,muziekteam],
    [{title:"Auto wassen",dueDate:"2026-12-12"}],
    [{category:"newsletter",subject:"Kerkdiensten",from:"De Rank",receivedAt:zaterdag.toISOString()}], zaterdag.getTime());
  const selectieDag = { acties:[],vandaag:[1],morgen:[],nieuws:[1],bezorging:[],
    tekst:"Bel morgen Hans. Er zijn geen bezorgingen." };
  for (const selectie of [undefined,selectieDag]) {
    const resultaat = dagBriefing(vandaagActief,dag,zaterdag,selectie);
    assert.equal(resultaat.secties.flatMap(s=>s.ids).length,2);
  }
  assert.equal(dagBriefing(vandaagActief,dag,zaterdag,{...selectieDag,nieuws:[99]}),null);

  const praktijk = vandaagActief.map(p => ({...p, soort:"beslissen",item:{...p.item,invoice:{
    ...p.item.invoice, supplier:"Testpraktijk, tandarts",paymentStatus:"unknown",
  }}}));
  const geenGezien = new Set();
  const mededelingen = dagMededelingen(praktijk,dag,zaterdag,geenGezien);
  assert.deepEqual(mededelingen.map(m=>m.tekst),["Vandaag wil je de auto wassen."],"Geen agenda van morgen of facturen van volgende week; wel geplande taak vandaag.");
  const gezien = new Set(mededelingen.flatMap(m => m.sleutels));
  assert.deepEqual(dagMededelingen([...praktijk].reverse(),dag,zaterdag,gezien),[]);
  const praktijkVandaag=praktijk.map(p=>({...p,termijn:"2026-12-12",item:{...p.item,invoice:{...p.item.invoice,dueDate:"2026-12-12"}}}));
  assert.match(dagMededelingen(praktijkVandaag,dag,zaterdag,geenGezien)[0].tekst,/de twee facturen van de tandarts al hebt betaald.*Ze staan hieronder klaar/);
  const zondag = new Date("2026-12-13T07:00:00+01:00");
  const nieuweDag = dagContext([muziekteam], [hans], [], [], zondag.getTime());
  const ochtend = dagMededelingen(praktijk,nieuweDag,zondag,gezien);
  assert.deepEqual(ochtend.map(m=>m.tekst),["Vandaag speel je met het muziekteam."]);
  const allesOchtendGezien=new Set([...gezien,...ochtend.flatMap(m=>m.sleutels)]);
  assert.deepEqual(dagMededelingen([],dagContext([], [hans], [], [], zondag.getTime()),zondag,geenGezien),[]);

  const zending = { conversationId:"pakket", receivedAt:zondag.toISOString(),
    shipment:{supplier:"Testwinkel",orderNumber:"123",status:"Onderweg"} };
  const metZending = dagContext([muziekteam], [hans], [], [zending], zondag.getTime());
  const nieuweMededelingen = dagMededelingen(praktijk,metZending,zondag,allesOchtendGezien);
  assert.deepEqual(nieuweMededelingen.map(m => m.tekst),["Bezorgupdate van Testwinkel: Onderweg."]);
  const allesGezien = new Set([...allesOchtendGezien,...nieuweMededelingen[0].sleutels]);
  assert.deepEqual(dagMededelingen(praktijk,metZending,zondag,allesGezien),[]);
  const gewijzigd = dagContext([muziekteam], [hans], [], [{...zending,shipment:{...zending.shipment,status:"Klaar om af te halen"}}], zondag.getTime());
  assert.match(dagMededelingen(praktijk,gewijzigd,zondag,allesGezien)[0].tekst,/Klaar om op te halen/);
  const open = praktijkVandaag.map(p => ({...p,soort:"betalen",item:{...p.item,invoice:{
    ...p.item.invoice,paymentStatus:"open_per_sender",
  }}}));
  assert.match(dagMededelingen(open,dag,zaterdag,geenGezien)[0].tekst,/Je moet nog twee facturen van de tandarts betalen/);
  assert.equal(JSON.parse(modelInvoer(open,zaterdag)).acties[0].factuurVan,"de tandarts");
  const alleenVandaag=dagContext([
    {id:"voorbij",title:"Fictief voorbij",hour:9,minute:0,end:"2026-12-12T10:00:00+01:00"},
    {id:"geen-einde",title:"Fictief voorbij zonder einde",hour:10,minute:0},
    {id:"lopend",title:"Fictief lopend",hour:11,minute:30,end:"2026-12-12T12:30:00+01:00"},
    {id:"later",title:"Fictief later",hour:14,minute:0},
  ],[{id:"morgen",title:"Fictief morgen",hour:8,minute:0}],[
    {id:"klaar",title:"Fictief voltooid",dueDate:"2026-12-12",completed:true},
    {id:"los",title:"Fictief losse taak",dueDate:null,completed:false},
    {id:"open",title:"Fictief open taak",dueDate:"2026-12-12",completed:false},
    {id:"toekomst",title:"Fictief toekomstige taak",dueDate:"2026-12-13",completed:false},
  ],[],zaterdag.getTime());
  const spreek=dagMededelingen(praktijk,alleenVandaag,zaterdag,geenGezien).map(m=>m.tekst).join(" ");
  assert.match(spreek,/Fictief lopend/);assert.match(spreek,/Fictief later/);assert.match(spreek,/Fictief open taak/);
  assert.doesNotMatch(spreek,/voorbij|morgen|voltooid|losse|toekomstige|tandarts/i);

  const betaalPunten = aandachtspunten(facturen, klok.getTime(), profiel);
  const betaalIds = betaalPunten.map(p => p.item.conversationId);
  assert.ok(!betaalIds.includes("betaald"));
  const bundels = betaalGroepen(betaalIds, betaalPunten, true);
  const bundel = bundels.find(g => g.length === 2);
  assert.deepEqual(bundel.map(p => p.item.invoice.amount).sort(), [50, 75]);
  assert.deepEqual(bundel.map(p => p.item.invoice.invoiceNumber).sort(), ["a", "b"]);
  const { factuurBetaalgegevens } = await import("../lib/agent/factuur-betaalgegevens.ts");
  const codes = Object.fromEntries(bundel.map(p => [p.item.conversationId, factuurBetaalgegevens(p.item).payload]));
  assert.match(codes.a, /EUR50\.00/);
  assert.match(codes.b, /EUR75\.00/);
  assert.notEqual(codes.a, codes.b);
  assert.equal(factuurBetaalgegevens(facturen.at(-1)), null);
  assert.equal(bundels.length, 4);
  assert.equal(betaalGroepen(betaalIds, betaalPunten, false).length, 5);
  assert.equal(betaalGroepen(["a"], betaalPunten, true)[0].length, 2);
  assert.doesNotMatch(modelInvoer(betaalPunten, klok, profiel), /bundelFacturen|zelfDeclareren/);

  const gelijk = betaalPunten.filter(p => ["a", "b"].includes(p.item.conversationId)).map(p => ({
    ...p, soort: "beslissen", dringend: true,
    item: { ...p.item, invoice: { ...p.item.invoice, paymentStatus: "unknown" } },
  }));
  const laterOnderwerp = { ...proef[2], termijn: "2027-01-15",
    item: { ...proef[2].item, subject: "Zorgpremie voor 2027", shortSubject: undefined } };
  const briefpunten = [...gelijk, laterOnderwerp];
  const gegroepeerdeInvoer = modelInvoer(briefpunten, klok, { ...profiel, bundelFacturen: false });
  assert.equal(gegroepeerdeInvoer, modelInvoer(briefpunten, klok, { ...profiel, bundelFacturen: true }));
  assert.deepEqual(JSON.parse(gegroepeerdeInvoer).gelijkeFacturen, [{ ids: [1, 2], verwijzing: "{facturen:1}" }]);
  const briefing = {
    samenvatting: "{facturen:1} De zorgpremie kun je later bekijken.",
    secties: [{ soort: "beslissen", ids: [1, 2] }, { soort: "voorbereiden", ids: [3] }],
  };
  for (const plan of [eenvoudigVooruitzicht(briefpunten, klok), lokaalPlan(briefing, briefpunten, klok)]) {
    assert.match(plan.samenvatting, /^Controleer eerst of de twee facturen .* al betaald zijn\./);
    assert.equal((plan.samenvatting.match(/15 december/g) ?? []).length, 1);
    assert.match(plan.samenvatting, /zorgpremie/i);
    assert.equal(plan.secties[0].ids.length, 2);
  }
  assert.match(lokaalPlan({ ...briefing, samenvatting: "{facturen:1}" }, briefpunten, klok).samenvatting, /zorgpremie/i);
  assert.equal(lokaalPlan({ ...briefing, samenvatting: "{facturen:1} Bekijk de zorgpremie vandaag morgen." }, briefpunten, klok), null);
  const nacht = new Date("2026-12-12T03:30:00+01:00");
  const nachtPunten = [...gelijk.map(p => ({ ...p, dringend: false })), laterOnderwerp];
  const keuzeNacht = lokaalPlan({ vervolg: 3 }, nachtPunten, nacht);
  assert.match(keuzeNacht.samenvatting, /Controleer eerst.*15 december.*zorgpremie/i);
  for (const plan of [keuzeNacht, eenvoudigVooruitzicht(nachtPunten, nacht)]) {
    assert.deepEqual([...voorsteActieIds(plan, nachtPunten)], nachtPunten.slice(0, 2).map(p => p.item.conversationId));
  }
  assert.equal(lokaalPlan({ vervolg: 1 }, nachtPunten, nacht), null);
  assert.equal(lokaalPlan({ vervolg: 9 }, nachtPunten, nacht), null);
  assert.deepEqual(JSON.parse(modelInvoer(nachtPunten, nacht, profiel)).eersteControle, [1, 2]);
  const declaratie = { ...facturen[0], declaration: "pending", paidAt: klok.toISOString(),
    nextAction: "Declareer de reiskosten", deadline: undefined };
  assert.equal(eenvoudigVooruitzicht(aandachtspunten([declaratie], klok.getTime(), profiel)), null);
  const metDeadline = aandachtspunten([{ ...declaratie, deadline: "2026-12-14" }], klok.getTime(), profiel);
  assert.equal(metDeadline[0].dringend, true);
  assert.match(eenvoudigVooruitzicht(metDeadline).samenvatting, /Declareer.*14 december/);
  const declaratieInvoer = JSON.parse(modelInvoer(metDeadline, klok, profiel));
  assert.equal(declaratieInvoer.zelfDeclareren, true);
  assert.equal(declaratieInvoer.acties[0].termijn, "nabij");
  const voorkeur = bewaard;
  const slot = { ...antwoord, classification: "reply_needed", subject: "Bevestiging tijdslot",
    body: "De reservering vervalt vandaag om 15.00 uur", deadline: "2026-12-14" };
  const reactie = { ...proef[0], item: pasMailGeheugenToe(slot, voorkeur), termijn: slot.deadline };
  const onbekend = { ...reactie, termijn: undefined, item: { ...reactie.item, body: undefined, nextAction: "Bevestig het tijdslot" } };
  assert.equal(JSON.parse(modelInvoer([onbekend, proef[1]], klok, profiel)).voorkeur, undefined);
  const alleenDatum = { ...onbekend, termijn: "2026-12-14" };
  assert.match(eenvoudigVooruitzicht([proef[1], alleenDatum], klok).samenvatting, /Het vervalt vandaag\./);
  assert.doesNotMatch(eenvoudigVooruitzicht([proef[1], alleenDatum], klok).samenvatting, /\buur\b/);
  for (const invoervolgorde of [[slot, facturen[0]], [facturen[0], slot]]) {
    const actueel = aandachtspunten(invoervolgorde, klok.getTime(), profiel);
    assert.deepEqual(actueel.map(p => p.soort), ["beantwoorden", "betalen"]);
  }
  for (const lijst of [[reactie, proef[1]], [proef[1], reactie]]) {
    const eerst = lijst.indexOf(reactie) + 1;
    const input = JSON.parse(modelInvoer(lijst, klok));
    assert.deepEqual(input.voorkeur, { eerst, daarna: [3 - eerst] });
    assert.equal(JSON.parse(modelInvoer(lijst, new Date("2026-12-14T15:05:00+01:00"))).voorkeur, undefined);
    const omgekeerd = { samenvatting: "Betaal eerst.", secties: [
      { soort: "betalen", ids: [3 - eerst] }, { soort: "beantwoorden", ids: [eerst] }] };
    assert.equal(lokaalPlan(omgekeerd, lijst, klok), null);
    const modeltekst = {
      samenvatting: "Bevestig eerst het tijdslot, want het vervalt {termijn:" + eerst + "}. Daarna is de factuur aan de beurt.",
      secties: [...omgekeerd.secties].reverse(),
    };
    assert.match(lokaalPlan(modeltekst, lijst, klok).samenvatting, /^Bevestig eerst.*15\.00.*Daarna/);
    for (const plan of [eenvoudigVooruitzicht(lijst, klok)]) {
      assert.deepEqual(plan.secties.map(s => s.soort), ["beantwoorden", "betalen"]);
      assert.match(plan.samenvatting, /^Beantwoord.*15\.00/);
    }
  }
  assert.equal(JSON.parse(modelInvoer([{ ...reactie, item: pasMailGeheugenToe(slot, geheugen) }, proef[1]], klok)).voorkeur, undefined);
  const { triageVoorkeur } = await import("../lib/agent/classify.ts");
  const mail = { ...slot, snippet: slot.body, fromEmail: "voorbeeld@example.test" };
  const hint = triageVoorkeur([mail], voorkeur);
  assert.match(hint, /time slot/);
  assert.doesNotMatch(hint, /@|hoeft_niet|receipt-1|fixture/);
  assert.equal(triageVoorkeur([mail], geheugen), "");
  assert.equal(triageVoorkeur([{ ...mail, subject: "Factuur F-12345", body: "Betaal EUR 52,00", snippet: "" }], voorkeur), "");
  const echtFetch = globalThis.fetch;
  try {
    const { classifyConversation } = await import("../lib/agent/classify.ts");
    for (const provider of ["openai", "anthropic", "gemini", "openrouter"]) {
      const aanvragen = [];
      globalThis.fetch = async (_, opties) => {
        aanvragen.push(JSON.parse(opties.body));
        return new Response("test", { status: 503 });
      };
      const opties = { provider, apiKey: "test", geheugen: { ...voorkeur, voorkeuren: [
        ...voorkeur.voorkeuren, { id: "privé-regel", soort: "antwoordverzoek", keuze: "mag", afzender: mail.fromEmail },
      ] } };
      await classifyConversation([mail], opties);
      await classifyConversation([{ ...mail, subject: "Factuur F-12345", body: "Betaal EUR 52,00", snippet: "" }], opties);
      assert.equal(aanvragen.length, 2);
      const instructies = aanvragen.map(a => a.instructions ?? a.system ?? a.systemInstruction?.parts[0].text ?? a.messages[0].content);
      assert.match(instructies[0], /Preferred tier.*antwoordverzoek: mag/);
      assert.match(instructies[0], /time slot expiring today/);
      assert.doesNotMatch(instructies[0], /voorbeeld@example|privé-regel|receipt-1|fixture-ontvangst|zelfDeclareren|bundelFacturen/);
      assert.doesNotMatch(instructies[1], /Confirmed user preferences/);
    }
  } finally { globalThis.fetch = echtFetch; }
  const invoer = modelInvoer(proef, now);
  assert.ok(!invoer.includes(openFactuur.conversationId) && !invoer.includes(openFactuur.fromEmail));
  const selectie = {
    samenvatting: "Betaal de factuur uiterlijk {termijn:2}. Beantwoord daarna de vraag.",
    secties: [{ soort: "betalen", ids: [2] }, { soort: "beantwoorden", ids: [1] }],
  };
  // Twee verschillende acties in één briefing, met de onzekerheid uit Gskin.
  const openStatus = { ...proef[1], soort: "beslissen", item: {
    ...openFactuur, invoice: { ...openFactuur.invoice, paymentStatus: "unknown" },
  } };
  const samenhang = {
    samenvatting: "Controleer eerst de factuur, omdat {betaalstatus:1}. Daarna kun je de vraag beantwoorden.",
    secties: [{ soort: "beslissen", ids: [1] }, { soort: "beantwoorden", ids: [2] }],
  };
  assert.equal(lokaalPlan(samenhang, [openStatus, proef[0]]).samenvatting,
    "Controleer eerst de factuur, omdat het nog onzeker is of die factuur al betaald is. Daarna kun je de vraag beantwoorden.");
  for (const ongeschikt of [
    "Controleer de factuur.\nBeantwoord de vraag.",
    "Controleer de factuur en beantwoord de vraag.",
    "De factuur is betaald. Beantwoord de vraag.",
    "Controleer de factuur vandaag morgen, omdat {betaalstatus:1}. Daarna kun je de vraag beantwoorden.",
  ]) assert.equal(lokaalPlan({ ...samenhang, samenvatting: ongeschikt }, [openStatus, proef[0]]), null);
  const rustig = { samenvatting: "Beantwoord de openstaande vraag.", secties: [{ soort: "beantwoorden", ids: [1] }] };
  assert.equal(lokaalPlan(rustig, [proef[0]]).samenvatting, rustig.samenvatting);
  const simulatie = async (url, opties) => {
    assert.equal(new URL(url).hostname, "127.0.0.1");
    assert.equal(opties.redirect, "error");
    if (url.endsWith("/show")) return Response.json({ details: { format: "gguf" }, model_info: { "general.architecture": "qwen2" } });
    assert.equal(JSON.parse(opties.body).messages[1].content, invoer);
    return Response.json({ done: true, message: { content: JSON.stringify(selectie) } });
  };
  const lokaal = lokaalPlan(await vraagLokaal("ollama", invoer, simulatie), proef);
  assert.match(lokaal.samenvatting, /15 december/);
  assert.deepEqual(lokaal.secties.map(s => s.ids[0]), [openFactuur.conversationId, antwoord.conversationId]);
  for (const fout of [null, { ...selectie, samenvatting: "Betaal € 500." },
    { ...selectie, secties: [{ soort: "betalen", ids: [1] }] },
    { ...selectie, secties: [{ soort: "betalen", ids: [2, 2] }] },
    { ...selectie, samenvatting: "Controleer dit uiterlijk {termijn:3}." }]) {
    assert.equal(lokaalPlan(fout, proef), null);
  }
  assert.equal(await vraagLokaal("ollama", invoer, async () => { throw Error("offline"); }), null);
  assert.equal(await vraagLokaal("ollama", invoer, async () => Response.json({ remote_model: "cloud" })), null);

  const ollama = modelVerzoek("ollama", invoer);
  const llama = modelVerzoek("llama", invoer);
  assert.equal(ollama.keep_alive, 90);
  assert.equal(Object.hasOwn(llama, "keep_alive"), false);
  assert.equal(Object.hasOwn(modelVerzoek("mlx", invoer), "keep_alive"), false);
  assert.deepEqual(ollama.messages, llama.messages);
  assert.deepEqual(ollama.format, llama.response_format.json_schema.schema);
  for (const engine of ["llama", "mlx"]) {
    const waarde = await vraagLokaal(engine, invoer, async url => {
      assert.equal(new URL(url).hostname, "127.0.0.1");
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(selectie) } }] });
    });
    assert.deepEqual(lokaalPlan(waarde, proef), lokaal);
  }

  console.log("✓ mail-agent verification passed");
  console.log(JSON.stringify(
    {
      conversations: (await store.readAssessments()).length,
      invoiceStatuses: byId(await store.readAssessments()),
    },
    null,
    2,
  ));
} finally {
  store.setAgentStoreDirectoryForTests(null);
  await rm(dir, { recursive: true, force: true });
}
