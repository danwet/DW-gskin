# Overdracht Gskin

19 december 2026 · werkmap `/Users/Daniel/Created Apps/DW Gskin`

## 23 december — push `22833db`

- Op verzoek van Daniel na de build gecommit en gepusht: `22833db` "Herstel mailafhandeling, aankoopgroepering en Knab-incasso's" naar `origin/main`; `git pull --rebase` was up to date. Bevat de Po-on/Joel/NVIDIA/Knab-fixes, de notificatie-lezenwijziging, de Knab message-id-splitsing, de Hue-wijzigingen en de Mac-build van 19:44.

## 23 december — Mac-build 19:44 (mailherstel en Knab-splitsing)

- `npm run desktop:build` geslaagd: `/Applications/Gskin.app` is van 23 december 19:44, 24,73 MiB; `codesign --verify --strict` OK. Bevat de opgeslagen fixes voor Po-on (één aankoop plus bezorgstatus), Joel (bewaarde thread heropent, afzender en ongelezen), NVIDIA (triage-orphan hersteld en volgorde aangepast), Knab (ieder bericht = eigen incasso via message-id; vier aparte kaarten), notificatie-lezen en de openstaande Hue-wijzigingen.
- Nog niet gepusht.

## 23 december — Knab-incasso's zijn aparte berichten, geen gedeelde thread

- Correctie van Daniel: ieder bericht van Knab is een **eigen incasso**, ook als Gmail ze op hetzelfde onderwerp in één thread zet. Het gaat om twee paren: 17 dec `1a281e16fd62dc11` (02:42 UTC, €10,30 PayPal) en `1a282f01d1c8d686` (07:38 UTC, €10,99 PayPal), beide incasso op 18 dec; en 21 dec `1a297f63ce14369b` (09:37 UTC, €5,18 PayPal) en `1a298298ca27f218` (10:33 UTC, €49,34 Vodafone), beide incasso op 22 dec.
- Oorzaak: `conversationId` was de Gmail-thread-id. Daardoor werd per paar één assessment bewaard (het laatst binnengekomen bedrag); de eerste incasso had geen eigen kaart. `archivedAt` stond op de samengevoegde kaart (18:03 UTC voor 17 dec, 21 dec voor 21 dec), terwijl de auto-archivering in `GET /api/inbox` alleen `sourceMessageId` archiveerde; de andere mail bleef in Gmail-inbox staan. Mijn eerste aanname dat het om twee berichten over dezelfde incasso ging, was fout.
- Fix in `lib/gmail/store.ts`: `opslagThreadId` gebruikt voor Knab-berichten (afzenderdomein `knab.nl`) de **message-id** als opgeslagen `thread_id`. Zo krijgt elk Knab-bericht een eigen `conversationId`, kaart en tijdlijnpost. Ook `GET /api/inbox` archiveert nu alle berichten van de (echte) thread via `archiveerIncassomail`; voor de gesplitste Knab-berichten is dat elk hun eigen bericht.
- Bestaande data hersteld: bij de vier Knab-berichten is `thread_id` gelijk aan `message_id` gezet, `triaged_at` gewist en zijn ze opnieuw getriageerd (3+1). Er zijn nu vier assessments: €10,30 + €10,99 op 18 dec en €5,18 + €49,34 op 22 dec, alle `waiting`/Incasso/Mag en alle met `archivedAt` 18:40:53 UTC. `komendeActies` toont op 17/18 dec beide PayPal-incasso's en op 21/22 dec PayPal + Vodafone; daarna vallen ze van de tijdlijn. De preview-route voor de berichttekst geeft 200; op de tijdlijnpost kan de bijbehorende mail geopend worden.
- `npx tsc --noEmit` groen. Nog niet gebouwd of gepusht.

## 23 december — NVIDIA-mail van 20 dec: triage-markering zonder beoordeling

- De mail "Welcome to the NVIDIA Developer Program" (thread/message `1a2932b3c7924deb`, 20 dec 11:16:53 UTC) stond niet in de assessments. Hij had wel `triaged_at` 11:31:01 UTC: van alle Gmail-berichten was dit de enige met triage-markering maar zonder kaart. Er was dus geen afhandeling, geen Gmail-actie en geen `savedAt` vastgelegd. De vier NVIDIA Accounts-mails van die dag staan wel in `verwijderd`; deze welkomstmail is nooit als kaart verschenen.
- Oorzaak: `triageStep` riep `markThreadTriaged` direct na `buildAssessment` aan, maar schreef `upsertAssessments(updates)` pas na de loop. Een mislukte of onderbroken state-write na het markeren liet de mail als triaged achter zonder beoordeling; de triage pakt alleen `triaged_at is null` op, dus hij kwam nooit terug. De exacte fout van 20 dec staat niet meer in de logs (de runlijst bewaart alleen de laatste 100 runs).
- Fix in `lib/gmail/sync.ts`: thread-ids worden verzameld en pas gemarkeerd nadat `upsertAssessments` geslaagd is. Mislukt opslaan, dan blijft de mail untriaged en wordt hij opnieuw geprobeerd. De bestaande orphan is hersteld: `clearTriagedFlag` en daarna `triageStep` (processed 1). De kaart is nu `info` / `hoeft_niet` / category newsletter / "Geen actie", shortSubject "Welcome to the NVIDIA Developer Program", receivedAt 2026-12-20. Daarna waren er 0 echte triaged-zonder-assessment-berichten (de andere zes zijn in `verwijderd`/hidden opgeslagen).
- `npx tsc --noEmit` groen. De Gmail-mail zelf is niet gearchiveerd: daarvoor is in deze ronde geen Gmail-token gebruikt. Nog niet gebouwd of gepusht.

## 23 december — Po-on dubbel Betaald en Joel-reply onzichtbaar: oorzaak en herstel

- **Po-on, oorzaak:** de bevestiging (`1a2a40834ea8e30a`, 17:52:10 UTC) had `purchase: paid, €29, order 41731WUC`, maar de 40 seconden latere statusmail (`1a2a408d0324f382`) kreeg van het model `purchase: {shop: Po-On, status: unknown}` zonder bedrag, product of ordernummer. `ShipmentsPanel` groepeert op ordernummer, anders op bedrag: daardoor werden het twee losse "Betaald"-rijen. Beide mails hebben `from: Po-On` en zijn in dezelfde minuut ontvangen.
- **Po-on, fix:** `betrouwbareAankoop` in `build.ts` verwerpt een `purchase` met status unknown zonder bedrag/product/orderNumber. `shipment.ts` herkent "verwachte bezorgtijd" als bezorging (status "Onderweg") en "bevestiging van je bestelling" als "Order bevestigd". `order-link.ts` kent een orderbevestiging en bezorgstatus van dezelfde afzender binnen 15 minuten aan elkaar toe, ook zonder ordernummer. Live herstel: statusmail heeft nu `shipment: {status: Onderweg, supplier: Po-On}` en geen purchase; bevestiging kreeg `shipment: Order bevestigd`; beide `orderKey: po on::41731wuc`. In de echte Gskin2-pagina staat nu één **Betaald Po-On €29** plus **Onderweg Po-On** (geen tweede Betaald-regel).
- **Joel, oorzaak:** de thread (`1a28057aee7aa384`) stond sinds de mail van Ineke van 16 december in Bewaard (`savedAt` 19:50 UTC). De reply van Joel (`1a29a3e68c427977`, 21 december 20:14:59 UTC) werkte `sourceMessageId` en `counterpartyMessageId` bij, maar niet de opgeslagen `savedAt`; `withUserState` beschouwde alleen handledAt/archivedAt als verouderd. Daardoor bleef de kaart uit `visibleItems` (Moet/Mag/Hoeft niet) en stond hij alleen in Bewaard. Bovendien koos build `counterparty` de eerste niet-eigen afzender (Ineke); de kaart heette daarom nog Ineke/i.vandewetering@gmail.com. Ten slotte bleef de thread in `notif.read` staan, zodat de reply ook geen nieuwe-mail/rode-stip-signaal gaf.
- **Joel, fix:** `savedAt` telt nu mee als oude afhandeling; `upsertAssessments` verwijdert bij een nieuw bericht savedAt (naast handled/archived) en zet needsAttention. `buildAssessment` gebruikt de meest recente afzender van de andere partij. `upsertAssessments` haalt de conversationId na de lock uit de notificatie-leeslijst; `AgentInbox` vertrouwt voortaan de server-leesstand (met bescherming tegen een oudere response) en neemt needsAttention ook buiten het dagvenster mee. Live herstel: Joel van de Wetering/jvandewetering@gmail.com, savedAt en savedVerdict weg, needsAttention true; thread uit `agent:notifications` verwijderd (185→184). In de echte Gskin2-pagina: **Nieuwe mail · Joel van de Wetering · 21 dec**, rode stip op Backlog, kaart in Ter informatie (classificatie blijft info/Hoeft niet/Geen actie); ook de Sam-melding noemt het ongelezen bericht van Joel.
- Getest: `npx tsc --noEmit` groen; detector `Onderweg`/`Order bevestigd`, `linkOrders` geeft beide dezelfde orderKey, `/api/inbox` en de echte pagina gecontroleerd. Werkafspraken bijgewerkt. Nog niet gebouwd of gepusht.

## 23 december — Hue 15% voor de buren op dezelfde schaal

- Daniel bevestigt dat de buren onafhankelijk zijn van zijn dimmer, maar veel te zwak branden. Automatisch raamlicht gebruikt nu minimaal niveau 15 op `sterkteVoorNiveau` (46% laagdekking), met dezelfde volle raammaskers als de eigen woning. Voorheen was minimaal 15% laagdekking vermenigvuldigd met een masker van max 69%; dat kwam visueel overeen met een zeer lage dimmerstand. De eigen woning en buitenlampen zijn ongewijzigd. Nog niet gebouwd.

## 23 december — Hue avondverlichting buren

- Automatische raamverlichting van de andere woningen begint bij schemering op minimaal 15% dekking. Overdag blijft deze uit; de eigen Hue-dimmer en buitenlampen behouden hun bestaande gedrag. Nog niet gebouwd of gepusht.

## 23 december — Horizontale tijdlijnscrollbar op Windows

- Screenshot van Edge op Windows bevestigt zichtbare horizontale scrollbar. De teruggezette venster-CSS bevatte `overflow-x:auto` en `scrollbar-width:thin`, waarmee de algemene scrollbar-verberging werd overschreven. Alleen deze twee waarden in `.komend-venster` gewijzigd naar `hidden` en `none`; `overflow-y:hidden` en bestaande `extraDatumRuimte` behouden. Werkafspraak bijgewerkt. Nog niet gepusht.

## 23 december — Hue dagschijnsel per raam

- Dag- en basisillustraties plaatselijk gecorrigeerd rond gloeilampen, kozijnen, deuren en trottoir. De nachtillustratie en dimcurve blijven gelijk. Vijf transparante halo-maskers zijn afgeleid van de bestaande Hue-raammaskers (vervaagde alpha minus originele alpha); alleen het ingeschakelde Hue-huis en de gekozen Custom lights krijgen deze subtiele randgloed. Bij Hue uit is de dynamische gloed nul. De dagasset is visueel bekeken op 1000px breedte. Nog niet in de Mac-app gebouwd.

## 23 december — push `3f9f0f6`

- Op verzoek van Daniel na de build gecommit en gepusht: `3f9f0f6` "Zet tijdlijn-CSS van gisteren terug" naar `origin/main`; `git pull --rebase` was up to date. Bevat de teruggedraaide 30px-oplossing, de tijdlijn-CSS van gisteren (`overflow-x:auto; overflow-y:hidden`), de gecorrigeerde werkafspraak en de Mac-build van 12:38.

## 23 december — Mac-build 12:38 (terugdraaiing 30px-oplossing)

- `npm run desktop:build` geslaagd: `/Applications/Gskin.app` is van 23 december 12:38, 24,61 MiB; `codesign --verify --strict` OK. Vervangt de 12:24-build: de eigen 30px-onderruimte is eruit, de tijdlijn-CSS staat weer als gisteren (`overflow-x:auto; overflow-y:hidden`).
- Het draaiende proces (PID 50142, gestart 12:26) is nog de vorige build; Gskin volledig afsluiten en heropenen om deze build te laden. Nog niet gepusht.

## 23 december — Correctie: datumonderruimte terug naar de CSS van gisteren

- Na Daniels correctie mijn eigen 30px-oplossing (`DATUM_ONDERRUIMTE`, commit `fb8ca6e`) volledig teruggedraaid: `KomendeActies.tsx` gebruikt weer exact `style={{paddingBottom:extraDatumRuimte}}`.
- De echte oorzaak zat in commit `8959b22` (vandaag 09:24): die verving de venster-CSS door `overflow:clip`. Gisteren (commit `52683a4`) stond: `.komend-venster {... overflow-x:auto; overflow-y:hidden; overscroll-behavior-x:contain; scrollbar-width:thin; scroll-padding-inline:16px; pointer-events:none}`. Die exacte CSS is nu terug; de datumonderruimte wordt daardoor weer meegerekend zoals gisteren.
- Gemeten na herstel (1440×1013, 8 labels): venster 616–906px (hoog 290px), labels 879–897px, 8/8 zichtbaar, `scrollWidth` = `clientWidth` (geen horizontale scrollbar). Ook op 1440×900, 1280×800/720, 1024×768/650 en 1920×1080: overal 8/8 zichtbaar.
- De 30px-regel in de werkafspraken is vervangen door de bestaande venster-CSS (overflow-x:auto; overflow-y:hidden + extraDatumRuimte). `npx tsc --noEmit` groen. Nog niet gebouwd of gepusht; de 12:24-build bevat nog de teruggedraaide 30px-versie.

## 23 december — push `fb8ca6e`

- Op verzoek van Daniel na de build gecommit en gepusht: `fb8ca6e` "Fix datumlabels onder tijdlijnstippen" naar `origin/main`; `git pull --rebase` was up to date. Bevat de datumlabel-fix, de werkafspraak en de Mac-build van 12:24.

## 23 december — Mac-build 12:24 (datumlabels op de tijdlijn weer zichtbaar)

- `npm run desktop:build` geslaagd: `/Applications/Gskin.app` is van 23 december 12:24, 24,61 MiB; `codesign --verify --strict` OK. Bevat de vaste 30px-onderruimte (plus 18px per extra datumregel) in het tijdlijnvenster.
- Het draaiende proces (PID 45699, gestart 12:21) is nog de vorige build; Gskin volledig afsluiten en heropenen om deze build te laden. Nog niet gepusht.

## 23 december — Datumlabels vallen weer onder de tijdlijnstippen vandaan

- Oorzaak: `.komend-venster` kreeg in commit `8959b22` (09:24) `overflow:clip`. De datumregel staat absoluut op `top:25px` in de 18px hoge datumknop onder de groep (dus tot 30px onder de groep) en de vensterpadding was alleen `extraDatumRuimte`, dat bij één datumrij 0 is. Gemeten op 1440×1013: venster eindigde op 954px, alle 8 datumlabels stonden op 966–984px en werden dus weggesneden.
- In `KomendeActies.tsx` reserveert het venster nu altijd `DATUM_ONDERRUIMTE = 30` plus `extraDatumRuimte` (18px per extra datumregel). Na de fix: venster 695–993px, labels 936–954px; 8/8 zichtbaar. Gecontroleerd op 1440×1013 en 1440×900, 1280×800 en 1280×720, 1024×768 en 1024×650, 1920×1080: overal 8/8 datumlabels binnen het venster.
- Werkafspraak toegevoegd: datumlabels onder de stippen blijven binnen het tijdlijnvenster. `npx tsc --noEmit` groen. Nog niet gebouwd of gepusht.

## 23 december — push `4e6ffe8`

- Op verzoek van Daniel na de build gecommit en gepusht: `4e6ffe8` "Verkort acties en afzendernamen; plaats nieuwe post-its hoger" naar `origin/main`; `git pull --rebase` was up to date. Bevat de korte actie-/afzendernamen (Betaal rekening, ICS, Howden), de hogere post-itplaatsing met overlap, de werkafspraken en de Mac-build van 12:20.

## 23 december — Mac-build 12:20 (korte acties/namen en hogere post-its)

- `npm run desktop:build` geslaagd: `/Applications/Gskin.app` is van 23 december 12:20, 24,61 MiB; `codesign --verify --strict` OK. Bevat de kortere actie- en afzendernamen ("Betaal rekening", ICS, Howden) en de nieuwe post-itplaatsing in de bovenste helft van de vrije verticale ruimte, met overlap toegestaan.
- Het draaiende proces (PID 36864, gestart 12:10) is nog de vorige build; Gskin volledig afsluiten en heropenen om deze build te laden. Nog niet gepusht.

## 23 december — Nieuwe post-its hoger op het canvas en mogen overlappen

- De automatische post-itplaatsing verdeelde de notities over de volle verticale hoogte met een positie per index (`yMin + (index + random)/aantal * spanY`), waardoor nieuwe/lagere notities onderaan het canvas belandden. Ook werden bij elke wijziging in de notitielijst alle automatische plekken opnieuw geloot.
- In `GskinFocusdashboard.tsx` landen nieuwe automatische notities nu in de **bovenste helft van de vrije verticale ruimte** (willekeurige x en y binnen die band) en mogen ze over bestaande notities heen vallen. Bestaande automatische plekken blijven behouden als er een notitie bijkomt; handmatig versleepte notities en hun grenzen blijven ongewijzigd.
- Werkafspraak toegevoegd: nieuwe post-its hoger op het canvas; overlap met bestaande post-its mag; alleen nieuwe notities krijgen een verse plek. `npx tsc --noEmit` groen. Nog niet in de browser bekeken, gebouwd of gepusht.

## 23 december — Kortste actie-en afzendernaam (ICS, Howden)

- ICS-actie ingekort van "Betaal creditcardrekening" naar **"Betaal rekening"**; de live kaart (`1a2a232c996e0b6c`) heeft `nextAction "Betaal rekening"` en de tijdlijn toont daar nu ook "Betaal rekening" (deadline 2027-01-13 ongewijzigd).
- `kortsteActieVorm` in `lib/actie-tekst.ts` verkort `creditcardrekening` automatisch naar `rekening` (ook met spatie: "creditcard rekening") en wordt toegepast in `schoneActie`; de AgentInbox toont `nextAction` voortaan ook via `schoneActie`. Werkafspraak: always de kortste duidelijke actievorm, korte merk-/bedrijfsvormen toegestaan.
- Bedrijfsnaamverkorter (`zonderBedrijfsvorm`) kent nu International Card Services → **ICS** en HowdenNL/Howden (incl. "Particulieren") → **Howden**; `particulieren` is ook een algemeen verwijderbaar achtervoegsel. `GskinVoorzicht` gebruikt de verkorter voor de afzenderregel in de contextlijst (`bron`/`partij`) en voor de afzender op de post-it.
- Bestaande opslag gelijkgetrokken met dezelfde afzenderverkorter: 19 assessments kregen een kortere `from` en/of `invoice.supplier` (o.a. International Card Services → ICS, HowdenNL Particulieren → Howden, Google Cloud Platform/Google Payments → Google, PayPal Europe… → PayPal, Servicepunt Parkeren Alkmaar → Parkeren Alkmaar, The Browser Company → The Browser, Sonos Developer Portal → Sonos). De ICS-actie en de Howden-kaarten zijn daarna via `readAssessments` gecontroleerd.
- Getest: `zonderBedrijfsvorm("International Card Services")` → ICS en `("HowdenNL Particulieren")` → Howden; `schoneActie("Betaal creditcardrekening")` → "Betaal rekening"; de live ICS-kaart houdt deadline 2027-01-13, blijft op de tijdlijn en wordt pas vanaf 10 januari dringend. `npx tsc --noEmit` groen. Nog niet gebouwd of gepusht.

## 23 december — Post-it pas binnen drie dagen, niet al in de Mag-week

- Shave (`Factuur 26145214`, uiterste betaaldatum 29 december, vandaag 23 december) stond als post-it "Betaal Shave Energy € 844,24" op het canvas terwijl `focusTabFor` hem op `later` (Mag) zette en hij dus niet in Moet stond.
- Oorzaak: `GskinVooruitzicht` voegde naast de dringende `punten` ook `magPunten` toe — niet-dringende aandachtspunten met een datum t/m `dashboard.dag + 6`. Die stonden daardoor 6/7 dagen voor de deadline al als post-it, terwijl de kaart in Mag hoorde. De `magPunten`-lus en de daarmee ongebruikte `focusTabFor`-import zijn verwijderd; het canvas gebruikt nu alleen de dringende `punten` uit `dagActies`.
- Gecontroleerd op de echte `/api/inbox`-items: `dagActies` is op 23 en 25 december 0 (geen post-it), wordt op **26 december** 1 met Shave als post-it (`termijn 2026-12-29`, 3 dagen vooruit) en blijft op 29 december post-it. In de Gskin2 dev-preview na reload: 0 post-its en geen "Even doen"-kop; de Shave-kaart blijft op de tijdlijn. Werkafspraak toegevoegd. Nog niet gebouwd of gepusht.

## 23 december — push `d724332`

- Op verzoek van Daniel na de build gecommit en gepusht: `d724332` "Zet ICS-rekening met 21-dagentermijn op tijdlijn en maak actie Betaal creditcardrekening" naar `origin/main`; `git pull --rebase` was up to date. Bevat de deadline-/termijnherkenning, de actiewijziging, de werkafspraak, de handover en de Mac-build van 12:08.

## 23 december — Mac-build 12:08 (ICS-deadline en Betaal-actie)

- `npm run desktop:build` geslaagd: `/Applications/Gskin.app` is van 23 december 12:08, 24,61 MiB; `codesign --verify --strict` OK. Bevat de ICS-deadline van 13 januari 2027, de actie "Betaal creditcardrekening", de tijdlijn- en postit-timing en de termijnherkenning.
- Het draaiende proces (PID 26069, gestart 11:55) is nog de vorige build; Gskin volledig afsluiten en heropenen om deze build te laden. Nog niet gepusht.

## 23 december — ICS op tijdlijn: Betaal creditcardrekening, deadline 13 januari 2027

- De ICS-mail zegt: "U heeft 21 dagen de tijd om uw rekening te betalen (gerekend vanaf de datum op het rekeningoverzicht)." De datum op het overzicht staat niet in de mail; op aanwijzing van Daniel is de ontvangstdatum (23-12-2026) + 21 dagen gebruikt → **deadline 2027-01-13**. De actie heet nu **"Betaal creditcardrekening"** (niet "Bekijk creditcardrekening").
- `deadlineUitTermijn` herkent nu ook "u heeft N dagen de tijd om ... te betalen" (betalen/voldoen/overmaken). In `buildAssessment` vult die termijn bij een ontbrekende `invoice.dueDate` zowel `invoice.dueDate` als `deadline` (niet bij een betaald/incasso-kaart).
- De live ICS-kaart is via `herstelAssessment` bijgewerkt: `nextAction "Betaal creditcardrekening"`, `deadline "2027-01-13"`, `invoice.dueDate "2027-01-13"`; `deadlineIsEstimate` undefined, `updatedAt` 2026-12-23T11:04:21.284Z. Verder ongewijzigd: action_needed, Mag, invoice.paymentStatus unknown, geen incasso.
- Gecontroleerd op de echte mail: termijn → 2027-01-13; `komendeActies` toont hem op 23 dec met titel "Betaal creditcardrekening", dag 2027-01-13 (21 dagen). Op 9 jan is het aandachtspunt nog niet dringend (geen post-it); vanaf **10 jan** (3 dagen vóór deadline) is `dringend` true en geeft `dagActies` de post-it. Werkafspraak bijgewerkt. Nog niet gebouwd of gepusht.

## 23 december — push `c4860cd`

- Op verzoek van Daniel na de build gecommit en gepusht: `c4860cd` "Maak envelopje van ongelezen mail rood in contextlijst" naar `origin/main`; `git pull --rebase` was up to date. Bevat de CSS-fix, de werkafspraak en de Mac-build van 11:53.

## 23 december — Mac-build 11:53 (rood enveloppje ongelezen mail)

- `npm run desktop:build` geslaagd: `/Applications/Gskin.app` is van 23 december 11:53, 24,61 MiB; `codesign --verify --strict` OK. Bevat de CSS-fix waardoor het enveloppje van een ongelezen mail ook in de Backlog/contextlijst rood wordt.
- Het draaiende proces (PID 89144, gestart 11:02) is nog de vorige build; Gskin volledig afsluiten en heropenen om deze build te laden. Nog niet gepusht.

## 23 december — Rood envelopje voor ongelezen mail in de contextlijst

- In de Backlog/mijn actie nodig-lijst kreeg het ICS-item wel de gesloten enveloppe en de klasse `gskin2-nieuwe-envelop` (title "Nieuwe mail"), maar bleef het icoon gedempt blauw. De rode CSS-regel was alleen geschreven voor `.gskin2-context .gskin2-actie .gskin2-nieuwe-envelop`; de contextlijst gebruikt in dit pad een knop met de klasse `post-rij`.
- De bestaande regel in `app/globals.css` geldt nu ook voor `.gskin2-context .post-rij .gskin2-nieuwe-envelop svg`. Werkafspraak toegevoegd: ongelezen e-mail krijgt een rood gesloten envelopje, gelezen mail het gedempte open icoon.
- In de draaiende dev-preview met Gskin2-skin en dev-login gecontroleerd: het ICS-item in "Mijn actie nodig" is ongelezen, heeft de klasse en title, en de computed `svg`-kleur ging van `rgb(80, 88, 135)` naar `rgb(229, 52, 47)` (`var(--dot-red)`). Geen build of push.

## 23 december — push `997a043`

- Op verzoek van Daniel na de build gecommit en gepusht: `997a043` "Herstel ICS-rekeningoverzicht, incasso- en waarschuwingsregels en Hue-glas" naar `origin/main`; `git pull --rebase` was up to date.
- Bevat het ICS-herstel, de aangescherpte incasso-/waarschuwingsregels, de openstaande Hue-glaswijzigingen en de Mac-build van 11:01.

## 23 december — Mac-build 11:01 (ICS-herstel, regel-fixes en Hue)

- `npm run desktop:build` geslaagd: `/Applications/Gskin.app` is van 23 december 11:01, 24,61 MiB; `codesign --verify --strict` OK. Bevat het herstel van de ICS-kaart, de aangescherpte incasso-/waarschuwingsregels en de openstaande Hue-glaswijzigingen.
- Het draaiende proces (PID 70236, gestart 10:36) is nog de vorige build; Gskin volledig afsluiten en heropenen om deze build te laden. Nog niet gepusht.

## 23 december — ICS-rekeningoverzicht hersteld (verdwaald tussen incasso en waarschuwing)

- De mail `1a2a232c996e0b6c` van International Card Services ("Uw rekeningoverzicht bekijken en betalen") was niet verwijderd of gearchiveerd, maar kwam in geen enkele lijst: aandachtspunten sloegen `incasso: true` over, `overigeMailgroepen` sloeg incassomeldingen over, `recenteIncassos` vereiste een incassodatum (die er niet was) en Nieuws toont alleen nieuwsbrieven terwijl de categorie `admin` was.
- Twee regels maakten de tegenstrijdige staat: de voorwaardelijke zin "Betaalt u uw rekening per automatische incasso, dan hoeft u uiteraard niets te doen" zette `meldtIncasso`/`isOnvoorwaardelijkeIncasso` aan, en "het openstaande saldo … vindt u op icscards.nl" matchte de waarschuwingsregel (`saldo … op`) → "Saldo laag, top-up nodig" / "Dienst stopt zonder top-up". `herstelZuivereIncassos` zette de kaart op waiting/Incasso; `herstelDienstwaarschuwingen` zette daar bovenop action_needed/Waarschuwing/Impact en liet `incasso: true` staan.
- Aangepast: `zonderVoorwaardelijkeIncassoZinnen` in `lib/agent/incasso.ts` verwijdert voorwaardelijke/zinsvragen over automatische incasso vóór `meldtIncasso`, `meldtIncassoRuim` en `isOnvoorwaardelijkeIncasso`; de losse `saldo … op`-optie in `lib/actie-tekst.ts` is vervangen door een echte "saldo is (bijna) op"-formule; `dienstwaarschuwingPatch` in `lib/agent/kwaliteit.ts` slaat incassokaarten over. Werkafspraken bijgewerkt.
- De kaart is via `herstelAssessment` hersteld: `classification action_needed`, `tier mag`, `category invoice`, `nextAction "Bekijk creditcardrekening"`, `priorityReason "Rekeningoverzicht staat klaar"`, `invoice.paymentStatus unknown`, `paymentAdvice "Bekijk het overzicht in Mijn ICS en betaal op tijd."`; `incasso`, `incassoDate`, eerdere waarschuwing/impact en `preparedAction` zijn weg. Geen deadline: de mail noemt alleen 21 dagen vanaf de datum op het rekeningoverzicht en die datum staat niet in de mail. `updatedAt` 2026-12-23T09:59:37.933Z.
- Gecontroleerd: de echte ICS-tekst geeft na de fixes `false` voor `isDringendeDienstwaarschuwing`, `meldtIncasso` en `isOnvoorwaardelijkeIncasso`, terwijl echte incassozinnen en "saldo is bijna op" positief blijven; `readAssessments` houdt de herstelde waarden vast en `aandachtspunten` neemt de kaart nu op als niet-dringende `beslissen`-post (post-it "Bekijk creditcardrekening"). Nog niet gebouwd of gepusht.

## 23 december — Hue-glas en dagschijnsel

- Dag-, basis- en nachtillustratie: glasvlakken per raam nauwkeurig begrensd, kozijnen en balkon in dag/basis hersteld naar oorspronkelijke kleur; tweede woning als referentie voor donker glas. Bloemen en overige objecten voor het glas uitgespaard waar het bestaande masker dit aangeeft. Restgloed op trottoir lokaal verminderd in dag- en basisbeeld. Visuele controle van de dag- en basisassets op 1000px breedte; dimcurve en lichtlagen ongewijzigd. Nog geen nieuwe Mac-build.

## 23 december — Hue-dimcurve verzacht

- Exponent van 0,2 naar 0,5: 30% geeft circa 60% in plaats van 81% visuele lichtsterkte. De versterkte raammaskers en de echte dimmerwaarde blijven gelijk.

## 23 december — push `4c6eddd`

- Op verzoek van Daniel na de build gecommit en gepusht: `4c6eddd` "Corrigeer Mercedes-factuur, PDF-bijlagepreview en Hue-raamhelderheid" naar `origin/main`; `git pull --rebase` was up to date.
- Bevat de Mercedes-factuurcorrectie, de PDF-bijlagepreview via pdf.js en de openstaande Hue-raamhelderheid/dimcurve-wijzigingen. De Mac-build van 10:16 bevat deze wijzigingen.

## 23 december — Mac-build 10:16 (Mercedes-factuur, PDF-preview en Hue)

- `npm run desktop:build` geslaagd: `/Applications/Gskin.app` is van 23 december 10:16, 24,65 MiB; `codesign --verify --strict` OK.
- Bevat de gecorrigeerde Mercedes-Benz-factuur (al betaald → info), de pdf.js-preview voor originele PDF-bijlagen en de openstaande Hue-raamhelderheid/dimcurve-wijzigingen. Het draaiende proces (PID 40229, gestart 09:56) is nog de vorige build; Gskin volledig afsluiten en heropenen om deze build te laden. Nog niet gepusht.

## 23 december — Mercedes-Benz-factuur al betaald + originele PDF-preview

- De mail `1a2a2145605efa48` "Uw factuur bij abonnement 011000444307" stond fout als open factuur: `action_needed`, `moet`, "Betaal € 14,50", deadline 2026-12-26 (schatting), impact "Aanmaning of incassokosten mogelijk" en `paymentStatus: open_per_sender`.
- De bijlage `SUBSCRIPTION_RECURRING_INVOICE-011000444307.pdf` (twee pagina's) is gelezen: **Betalingswijze KREDIETKAART**, abonnement voor 19.12.2026–18.01.2027, netto € 11,98 + btw € 2,52, **Totaal betaald bedrag € 14,50**. Er staat geen openstaand bedrag, IBAN, betaalverzoek of betaaldatum/vervaldatum in; de mail zelf zegt alleen dat de factuur voor de huidige factureringsperiode bijgevoegd is. Conclusie: dit is een doorlopend creditcardabonnement dat al is betaald, geen actie voor Daniel.
- `attachmentShowsPaidTotal` in `lib/agent/build.ts` herkent zo'n betaald totaal in de bijlagetekst. `buildAssessment` zet dan `classification info`, `tier hoeft_niet`, `nextAction "Geen actie"`, `priorityReason "Al betaald volgens de bijlage"`, `invoice.paymentStatus paid_confirmed`, een korte `paymentAdvice`, `deadline`/`deadlineIsEstimate`/`impact` weg en legt een `payment`-record vast (EUR 14,50, factuurnummer). Regel toegevoegd aan `STANDAARD_WERKAFSPRAKEN`.
- De bestaande kaart is via `herstelAssessment` live bijgewerkt (updatedAt 2026-12-23T09:11:01.768Z): `info`/`hoeft_niet`/"Geen actie", betaald, geen deadline, `paymentStatus paid_confirmed`; `mailFacts.invoice` is gelijkgetrokken. Opnieuw gelezen via `readAssessments`.
- Previewfix: de paperclip opende voor PDF's een iframe, dat in de Mac-WKWebView leeg bleef. `AtelierList` gebruikt voor `preview === "pdf"` nu de bestaande `InvoicePreview` (pdf.js-canvas) met `allePaginas`; `InvoicePreview` rendert daarvoor alle pagina's (scan-gebruik blijft pagina 1). `app/api/gmail/berichtdelen` herkent een PDF nu ook aan de `.pdf`-extensie als Gmail `application/octet-stream` als mime geeft.
- Getest: `npx tsc --noEmit`; `buildAssessment` op de echte Mercedes-mail/bijlagetekst gaf info/hoeft_niet/Geen actie/paid_confirmed en een payment-record; de live state is na herstel opnieuw gelezen. De aangepaste `InvoicePreview` met een tweetraps-PDF-fixture in headless Chrome: 2 canvassen met inhoud, aria-labels "pagina 1 van 2"/"pagina 2 van 2". De echte Gmail-previewroute kon lokaal niet worden opgeroepen omdat `GMAIL_TOKEN_SECRET` hier ontbreekt (409). Niet in de Mac-app handmatig bekeken; nog niet gebouwd of gepusht.

## 23 december — Hue-raamhelderheid

- De daglichtfactor dempte ingeschakeld Hue-binnenlicht tot 22%; de raammaskers hadden bovendien maximaal 69% dekking. Eigen Hue-ramen gebruiken nu de volledige dimcurve onafhankelijk van daglicht en aparte raammaskers met volle dekking. Ambientramen en buitenlampen behouden hun eigen dag/nachtweergave, beeldassets en echte Hue-dimmerwaarden blijven gelijk.

## 23 december — Hue-dimcurve

- Visuele dimcurve in `lib/hue/kleur.ts` aangepast van exponent 0,8 naar 0,2. Bij 25% stijgt de basislichtsterkte van circa 41% naar 79%; nul en 100% behouden hun eindwaarden. Geen beeldasset of echte Hue-dimmerwaarde aangepast.

## 23 december — Hue-daglicht

- Buitenlampen en ambientramen doven bij zonsopkomst; dag- en basisassets lokaal gecorrigeerd voor ingebakken gloed en donkerder glas. De visuele Hue-intensiteit is 15% hoger, de dimmeruitvoer blijft gelijk.

## 23 december — Mac-build en publieke fontkeuze (09:26)

- Mac-build geslaagd en geïnstalleerd in `/Applications/Gskin.app`; signature gecontroleerd. Dezelfde fontselectie is nu ook beschikbaar in de webversie.

## 23 december — The Californication ook op web

- Daniel bevestigde expliciet dat het aangeleverde font openbaar verspreid mag worden via GitHub/Vercel. Daarom staat de `@font-face` weer in de gedeelde stylesheet en is de keuze ook beschikbaar op web. Het originele TTF-bestand en de meegeleverde licentieverklaring worden meegecommit. De overige wijzigingen waren inmiddels gepusht in `8959b22`.

## 23 december — Definitieve Mac-build (09:24)

- Mac-build geslaagd en geïnstalleerd in `/Applications/Gskin.app`; de persoonlijke fontasset zit in de bundel en blijft lokaal. De publieke repository krijgt de overige wijzigingen en de desktopfontconfiguratie.

## 23 december — Mac-build (09:22)

- Build geslaagd en geïnstalleerd in `/Applications/Gskin.app` (24,64 MiB); `codesign --verify --strict` geslaagd. Bevat The Californication, Hue Soft v2, contextuele YouTube Focus, fullscreen, Windows PiP en eerdere lokale wijzigingen. Het gebundelde font is byte-identiek met Daniels bestand.

## 23 december — The Californication post-itfont

- `The Californication.ttf` uit Daniels zip toegevoegd aan `public/fonts/`, inclusief de meegeleverde licentieverklaring voor persoonlijk gebruik. Geregistreerd via `@font-face` in de desktopstijl en `NOTITIE_FONTS` (`californication`), verschijnt in de Mac-app onder Instellingen → Weergave → Notitie → Font. De openbare repository publiceert het fontbestand voor persoonlijk gebruik niet; het lokale bestand blijft voor toekomstige Mac-builds beschikbaar via `.gitignore`. De bestaande selectie blijft behouden. Nog niet gebouwd of gepusht.

## 23 december — Contextuele YouTube Focus en kijkgeschiedenis

- Oorzaak van ongerelateerde Focus-items: één sterk titelwoord kon een video doorlaten in `focusSignaal`, in likematches en in de lokale `recenteFocus`-herordening. `aanbevelingsQueries` zocht bovendien op losse ankerwoorden. Deze paden gebruiken nu `focusThemas` en `contextScore` op samenhangende voorbeelden, waarbij recent kijken zwaarder weegt en likes meetellen. Inhoudelijk verwante voorbeelden van verschillende kanalen versterken dezelfde belangstelling. Gegevens: titel, kanaal, tags en korte beschrijving uit de officiële YouTube API. Een extern kanaal moet minimaal een onderscheidend onderwerp plus tweede contextsignaal delen; voor motivatiecontent moet ook het genre aansluiten. Losse woorden zoals silence zijn geen anker. Geen opvulling met irrelevante items bij een bestaand profiel. De eerste 15 worden waar mogelijk gespreid over verwante kanalen.
- Zoekopdrachten blijven maximaal vijf, nu samengestelde thema's en maximaal 50 resultaten per zoekopdracht (zelfde search-quota). De kandidatenpool is maximaal 150; maximaal twee nieuwe kanalen met meerdere relevante zoekresultaten worden aangevuld met recente uploads, binnen de bestaande limiet van vier extra kanalen. Eén batch videos.list brengt context van recente kijkvoorbeelden en likes in; de metadata van zoekresultaten wordt bewaard in de querycache. Cacheversie voor Focus 12, querycache v2; de standaard abonnementenlijst behoudt zijn volgorde en cacheversie.
- De player gebruikte `youtube-nocookie.com`, waardoor embedded weergaven niet bijdragen aan YouTube-personalisatie. Zowel browser-embed als native popout-playerroute gebruikt nu `www.youtube.com`; CSP, origin en native framecontrole volgen dat (oude embed ook toegestaan voor overgang). De officiële YouTube API ondersteunt geen lezen/schrijven van de echte kijkgeschiedenis; registratie blijft afhankelijk van ingelogde YouTube-sessie, geschiedenisinstellingen en browsercookiebeleid. Het Gskin-kijkgedrag blijft werken. Zie https://developers.google.com/youtube/data/revision_history en https://support.google.com/youtube/answer/171780.
- Geïsoleerde test met Joker-motivatie, gewone stiltevideo's, autoreparatie, filmrecensie en vijf relevante video's op verschillende kanalen: vijf samengestelde Joker-queries, de vijf verwante video's toegelaten, vier irrelevante afgewezen, twee nieuwe kanalen gevonden. Aanvullende test zonder tags (Joker alleen in terugkerende videobeschrijvingen) gaf eveneens samengestelde Joker-queries en wees de ongerelateerde resultaten af. Mock van videos.list bevestigt de metadata en duur. Geen live YouTube-zoekquota gebruikt. Echte kijkhistorie nog niet bevestigd, noch de live Focus-resultaten. Nog niet gebouwd of gepusht. Werkafspraken bijgewerkt.

## 23 december — Hue Soft v2

- Vervang de dag-, basis- en nachtillustratie plus zon/maan en bronlichtmaskers door de assets uit `Gskin-Hue-soft-v2.zip` (1774×887). De gezamenlijke bronmaskers zijn per woning gesplitst; ontbrekende raamvlakken (o.a. de erker van woning 2, zolder en dormer) zijn aan de nieuwe gevelgeometrie toegevoegd. De buitenlichtmaskers sluiten aan op de nieuwe lampen/grondposities en zijn buiten de ruiten gehouden; de gevelmaskerlaag is opnieuw afgeleid van de vensters.
- `LICHTPUNTEN` opnieuw ingemeten in procenten op de nieuwe illustratie. Bestaande ID's, standaardkeuzen en opgeslagen Custom lights blijven geldig; de tweede lamp bij de voordeur van huis 3 is afzonderlijk klikbaar en standaard uit. De straatlantaarn en het grondschijnsel zijn naar de nieuwe positie geschoven. De regen, Hue-dimming en dag/nachtlogica volgen de bestaande implementatie.
- Visuele Chrome-fixture met nieuwe assets en lichtmaskers gecontroleerd voor custom en alle lichten aan. Het echte Custom lights-component is geïsoleerd getest: alle 34 knoppen raakten hun eigen klikzone, wisselden aria-pressed en precies één lichtlaag, en herstelden de originele selectie bij een tweede klik. De meegeleverde rasterlagen bevatten enig restlicht; de per-lichtmaskers regelen alleen de toegevoegde gloed. Nog niet in de Mac-app gebouwd of gepusht.

## 22 december — Windows video-popout

- YouTube gebruikt op Windows uitsluitend Document Picture-in-Picture (Chrome/Edge), met lege documenttitel en `disallowReturnToOpener: true` om de terugkeerknop van de browser te verbergen waar ondersteund. Als PiP ontbreekt of wordt geweigerd, blijft de speler ingebed en verschijnt bij een handmatige klik een melding. De gewone browser-popup met titelbalk wordt op Windows niet meer geopend. De native Mac-route blijft ongewijzigd. X gebruikt al video-PiP en krijgt dezelfde hint bij Document PiP. De browser behoudt beheer over zijn eigen vensterdecoratie. Nog niet op Windows of Vercel getest of gepusht.

## 22 december — YouTube fullscreen

- De Mac-knop stuurde een fullscreenopdracht naar het ingebedde, niet-resizable kindvenster terwijl de kaart periodiek positie en grootte bleef sturen. De native route maakt hetzelfde spelervenster tijdelijk zelfstandig, schakelt naar macOS simple fullscreen en blokkeert positie-, dim- en focusupdates vanuit de kaart. Escape of de sluitknop in de volle speler verlaat fullscreen en herstelt kaart of popout zonder videoreload. Bij sluiten of wisselen wordt de native modus opgeruimd. De browserknop heeft tevens WebKit-fallback; native fouten worden gemeld in plaats van stil genegeerd. Nog niet in de draaiende Mac-app getest of gebouwd.

## 22 december — Tijdlijn zonder horizontale scrollbar

- `KomendeActies` gebruikt uitsluitend de gemeten beschikbare baanbreedte; de oude minimale breedte van 88px per datum forceerde horizontale uitloop. De kaartbreedtes en tussenruimte krimpen nu mee, de datumlabels behouden hun bestaande rijverdeling en de stippen volgen de schaal. `.komend-venster` gebruikt `overflow:clip`, zodat er geen horizontale scrollbar ontstaat. Werkafspraak bijgewerkt. Geen Mac-build op dit verzoek.

## 22 december — Mac-build (19:22)

- Build geslaagd en geïnstalleerd in `/Applications/Gskin.app`; `codesign --verify --strict` geslaagd. Bevat de Hue-sliderfix. Visuele controle tijdens slepen in de draaiende Mac-app staat nog open.

## 22 december — Hue-slider beeldstabiliteit

- Tijdens slepen was in de opname te zien dat de straat tijdelijk minder scherp rendert. De straat wordt nu centraal in het kader geplaatst met grid-layout in plaats van een getransformeerde beeldlaag. Lichtmaskers blijven gemonteerd bij elke helderheidswaarde, ook nul; tijdens actieve sliderbediening worden de lichtovergangen rechtstreeks bijgewerkt zonder op elke stap nieuwe CSS-transities te starten. De dimmer blijft live reageren. Geen nieuwe Mac-build op dit verzoek; het specifieke WKWebView-gedrag moet nog in de geïnstalleerde app worden bevestigd.

## 22 december — Mac-build (07:55)

- Build geslaagd en geïnstalleerd in `/Applications/Gskin.app`; `codesign --verify --strict` geslaagd. Bevat het subtiele regenpatroon en de correctie van de buitenlichtgloed over het rechterraam. Het maskerverschil is gemeten en beperkt tot 85×152 pixels rond het rechterraam; de draaiende Mac-app is nog niet visueel gecontroleerd.

## 22 december — Rechterraam Hue-straat

- Het rechteronderraam van de rechterwoning kreeg een tweede, felle lichtgloed door overlapping van het buitenlichtmasker (`exterior-house-5.png`). De gloed van dat specifieke buitenlicht is lokaal afgezwakt en uit de glazen ruit gemaskeerd met het bestaande venstermasker. Het binnenlicht volgt dezelfde helderheid als de andere ramen. De overige buitenlichtpunten zijn behouden.

## 21 december — Hue-regen

- Het doorlopende, gelijkmatige CSS-strepenpatroon is vervangen door een statische regenlaag (`public/hue/rain.svg`) met korte, verspreide, schuin vallende druppels in wisselende lengte, dikte en dekking. Bestaande donkere weerlaag en raamverlichting zijn behouden. Geen animatie of extra API. Nog niet in de Mac-app gebouwd.

## 21 december — Mac-build (23:15)

- `npm run desktop:build` geslaagd; geïnstalleerd in `/Applications/Gskin.app` (24,27 MiB); `codesign --verify --strict` geslaagd. Bevat spontane Sam-reacties, lokaal uitspraakgeheugen en warmup van de gekozen engine. Nog niet in de draaiende app getest of gepusht.

## 21 december — spontane Sam-reacties op actuele gebeurtenissen

- Vaste arrays met nieuwe-mail- en afrondingszinnen en de gegenereerde lege-briefingroulatie zijn verwijderd. `lib/sam-reactie.ts` formuleert bij nieuwe mail, het laatste afgehandelde briefje en een klik zonder zichtbare briefing een eigen korte reactie via lokale Ollama (`qwen2.5:3b`) met opgeslagen karakter. De inbox geeft werkelijk nieuwe berichten en bestaande beoordeling, afzender, actie en reden door. De afronding gebruikt actuele ongelezen berichten. Automatische meldingen mogen stil zijn. Bij onbereikbare of onbruikbare AI geeft een nieuwe-mailmelding de bestaande bel; een expliciete klik krijgt een feitelijke terugvaltekst.
- De laatste twaalf uitgesproken teksten blijven lokaal beschikbaar; exacte en sterk gelijkende herhaling worden afgewezen. Alleen eerdere formuleringen uit dezelfde actuele situatie gaan naar de modelprompt, om vermenging van oude en nieuwe afzenders tegen te gaan. Uitvoer wordt gecontroleerd op verzonnen acties in informatietoestanden, onbevestigde briefjes, labels, links en herhaling; een ongeschikte uitvoer kan opnieuw worden aangevraagd. De bestaande zichtbare briefing blijft feitelijk gevalideerd en wordt automatisch pas na de modelreactie of diens terugval voorgelezen. Annulering en de Chatterbox-keuze blijven behouden.
- `warmSamEngine` laadt de gekozen engine zonder fictieve audio te genereren; native warmup loopt op een blocking worker. Prefetch blijft voor de definitieve briefing. De oude voorbeeldenlijst in Assistent is verwijderd omdat de zinnen per gebeurtenis worden bedacht. Werkafspraak bijgewerkt.
- Stille echte Ollama-proeven met fictieve berichten gaven verschillende teksten voor dezelfde lege toestand en een afzendergerichte nieuwe-mailreactie; de kleine 3B-engine gaf ook onnatuurlijke of onjuiste zinnen, waarop de validatie en geheugenafbakening zijn aangescherpt. Het aanwezige 9B-model had in de proef ongeveer 55s koude start en 10–14s per volgende reactie, en gaf eveneens onhandige teksten; daarom 3B behouden. TypeScript en Cargo-check geslaagd. De live Mac-flow en de daadwerkelijke stemweergave zijn nog niet getest; nog niet gebouwd of gepusht.

## 21 december — Mac-build (22:39)

- `npm run desktop:build` geslaagd, geïnstalleerd in `/Applications/Gskin.app`; `codesign --verify --strict` geslaagd. Bevat het gecorrigeerde V2-pad, de zichtbare enginekeuze en de audio-optimalisaties. Nog niet in de draaiende app getest of gepusht.

## 21 december — V2-installatiepad en audioroute

- Oorzaak van de niet-werkende V2-knop: Rust zocht `Gskin/Sam/V2`, maar de werkelijke installatie staat in `Gskin/V2` naast `Sam`. Alle vereiste V2-modelbestanden en de gedeelde stemreferentie zijn op schijf gecontroleerd. De statusroute rapporteerde daardoor V2 als onbeschikbaar en de knop accepteerde geen klik. Het pad is gecorrigeerd.
- Instellingen → Assistent gebruikt de gedeelde reactieve enginekeuze en toont een vinkje plus Actief bij de selectie. Ontbrekende modellen worden expliciet gemeld. Een enginewissel stopt oude audio; briefingtekst blijft behouden, prefetch wordt opnieuw opgebouwd. Cache en aanvraag gebruiken dezelfde vastgelegde engine, de worker meldt zijn engine bij start en de native WAV-response bevestigt deze met `x-gskin-engine`. Prefetch stuurt alleen 204 terug naar de frontend, geen overbodige WAV-kopie. Status/annulering wachten niet op het laden van een model.
- Echte stille workerproeven met dezelfde Nederlandse tekst en stemwaarden: V2 start 45,81 s, generaties 10,94/3,65 s (2,81 s audio); V3 start 4,46 s, generaties 9,92/9,72 s (2,65 s audio), verschillende WAV-hashes. Beide engine-identiteiten bevestigd. De eerste V2-modelstart is dus aanzienlijk duurder; prefetch en hergebruik van de worker blijven belangrijk. TypeScript en Cargo gecontroleerd. De geïnstalleerde Mac-app en de knopwissel daarin zijn nog niet getest; geen nieuwe build of push op dit verzoek.

## 21 december — Mac-build 22:20 (Chatterbox-wissel)

- `npm run desktop:build` geslaagd en geïnstalleerd: `/Applications/Gskin.app` is van 21 december 22:20, 24 MiB, `codesign --verify --strict` OK.
- Bevat de voice-engine fallback, prefetch-heropbouw en de bijbehorende werkafspraak. De oude app (PID 23124, gestart 19:10) draait nog; die moet volledig worden afgesloten en opnieuw geopend om deze build te laden. Nog niet gepusht.

## 21 december — Chatterbox V2/V3-wissel en prefetch

- Klacht: de V2/V3-schakelaar in Instellingen → Assistent leek niets uit te maken; na een andere engine kiezen en op het lijnenspel klikken moest de briefingtekst niet opnieuw worden geanalyseerd.
- Codecontrole: de briefingtekst wordt gegenereerd met `schrijfSleutel`/`inhoudSleutel` (tekstengine; op desktop `ollama`) en hangt niet van de stem-engine af. Alleen de prefetch en de engine in de spraakaanvraag volgen `leesVoiceEngine()`.
- Wel gevonden: `kiesEngine` riep `annuleerSamPrefetch()` en `bewaarVoiceEngine()`, maar niets luisterde naar `VOICE_ENGINE_GEWIJZIGD`. De prefetch werd dus gewist en nooit voor de nieuwe engine heropgebouwd; klikken op het lijnenspel moest de nieuwe engine daardoor koud synthesen. Daarnaast keek `leesVoiceEngine()` alleen naar localStorage en sloeg `bewaarVoiceEngine()` opslagfouten stil over. In de draaiende 19:10-app stond `gskin-voice-engine-v1` niet in localStorage, er was geen V2-spraakcache en alleen de V3-worker liep; de keuze kwam dus niet in de spraakaanvraag.
- Opgelost: `lib/voice-engine.ts` heeft nu een sessiekeur in het geheugen plus een sessionStorage-fallback en `useVoiceEngine()` voor React. `GskinVoorzicht` gebruikt die alleen in de dependencies van de briefing-/lege-briefing-prefetch; de tekstgeneratie-effect blijft ongewijzigd (dezelfde tekst wordt niet opnieuw beoordeeld). `warmSamMeldingen` bouwt de statusmeldingen na een wissel opnieuw op voor de nieuwe engine.
- Werkafspraak toegevoegd in `STANDAARD_WERKAFSPRAKEN`. Getest: `npx tsc --noEmit`; losse test van `voice-engine` met geforceerde localStorage-fout (sessiekeur blijft v2); prefetch-simulatie: na `annuleerSamPrefetch()` + wissel naar v2 worden de 14 statusmeldingen opnieuw met engine v2 ingepland. Niet handmatig in de Mac-app getest (CUA-toegang werd niet verleend). Nog niet gebouwd of gepusht.

## 21 december — Mac-build 22:06 (Google Analytics-zendingsfix)

- `npm run desktop:build` geslaagd en geïnstalleerd zonder blokkade: `/Applications/Gskin.app` is van 21 december 22:06, 24 MiB, `codesign --verify --strict` OK.
- Bevat de aangescherpte zendingsdetectie en `herstelValseZendingen`. Nog niet gepusht.

## 21 december — Google Analytics-email ten onrechte als zending

- De kaart van Google Analytics (`1a298c7bd752f2dd`) stond al goed op `classification: info`, `category: newsletter`, `nextAction: Geen actie`, maar had tóch een `shipment` (`status: Update`, `carrier: Ups`). De oorzaak zat in `lib/agent/shipment.ts`: `TRACKING_WORD` matchte het losse woord "Track" in "Track customer behavior with key events", en `CARRIERS` (zonder woordgrenzen) matchte "ups" in "sign ups". Er staan geen pakket-, bezorg- of vervoerderswoorden in de mail; `mergeShipment` hield de `Update`-zending toch omdat de valse carrier "Ups" als bewijs gold.
- Aangescherpt: `CARRIERS` heeft woordgrenzen en UPS matcht alleen als hoofdletters (`\bUPS\b`). Losse trackingwoorden tellen alleen met pakket-/vervoerdercontext; expliciete termen als track & trace, trackingnummer en barcode blijven sterk bewijs. De nieuwsbriefgrens houdt ook rekening met een echte bezorgzin. Een statistiek-/prestatierapport is in `STANDAARD_WERKAFSPRAKEN` expliciet informatie, geen zending.
- Nieuw `lib/agent/shipment-heal.ts` (`herstelValseZendingen`) hercontroleert bestaande zwakke `Update`-zendingen aan de bronmail en haalt de zending weg als `detectShipment` niets meer ziet. Aangeroepen bij de inbox-load (`app/api/inbox/route.ts`) en na de sync (`lib/gmail/sync.ts`).
- Live herstel uitgevoerd: bij Google Analytics is `shipment` verdwenen; `classification info` / `category newsletter` blijven staan. De enige overgebleven shipment is de echte bezorgde Police Lifestyle-order. Getest: `npx tsc --noEmit`; detectietests op de echte Google-tekst (false/null) en twaalf synthetische bezorg-/marketinggevallen (goed); live state na herstel gecontroleerd. Nog niet gepusht.

## 21 december — push `d9c84cf`

- Op verzoek van Daniel na de build gecommit en gepusht: `d9c84cf` "Versterk post-it-inspringing en lijn incasso-rijen uit" naar `origin/main`; `git pull --rebase` was up to date.
- Bevat de sterkere post-it-inspringing en de incasso→incasso-tussenruimte; de Mac-build van 19:31 bevat deze wijzigingen.

## 21 december — Mac-build 19:31 (post-it-inspringing en incasso-spacing)

- `npm run desktop:build` geslaagd en de installatiestap slaagde nu zonder blokkade: `/Applications/Gskin.app` is van 21 december 19:31, 24 MiB, `codesign --verify --strict` OK.
- Bevat de sterkere post-it-inspringing (tweede regel ~27–41px rechts van de eerste) en de incasso→incasso-tussenruimte gelijk aan Betaald→incasso. De dev-server draait nog op http://localhost:3000.

## 21 december — Post-it-inspringing versterkt

- `regel2Start` in `components/GskinFocusdashboard.tsx` telt nu de `actieMarge` van de eerste regel op bij een vaste, licht variërende inspringing (basis 28–40px, ±1,4px). De tweede regel springt daardoor altijd ~27–41px naar rechts in; voorheen wisselde de start per notitie (soms naar links) en was de zichtbare sprong voor het screenshot-briefje maar klein.
- De CSS-formule (padding-left + negatieve text-indent) is ongewijzigd; alleen de berekende `--regel2-start` is groter. De eerdere terugdraai van de links-uitgelijnde variant blijft gelden; dit is de sterkere inspringing die Daniel daarna vroeg. Vastgelegd in `STANDAARD_WERKAFSPRAKEN`.
- Getest: `npx tsc --noEmit`; de nieuwe inspringingsmarge is 26,6–41,4px over de acht notitiestanden. In headless Chrome met de echte stylesheet: representatief oud 14px → nieuw 30px (marge 4, start 34); eenwoord-tweede-regel 36px. Nog niet gepusht. Dev-server draait nog op localhost:3000.

## 21 december — Post-it-uitlijning teruggedraaid

- De wijziging van 19:26 waarbij de tweede regel van de post-it-actietekst op dezelfde voormarge begon (en een eenwoord-tweede-regel niet meer rechts uitlijnde) is op verzoek van Daniel teruggedraaid: hij wil juist dat de tweede regel inspringt. De CSS in `app/globals.css` en de logica in `components/GskinFocusdashboard.tsx` zijn teruggezet naar de toestand vóór die wijziging; de werkafspraakregel is verwijderd. De incasso→incasso-tussenruimtewijziging van eerder die avond blijft staan. Nog niet gepusht; dev-server draait nog.

## 21 december — Verticale ruimte tussen incasso-rijen gelijk aan Betaald→incasso

- In `app/globals.css` is de regel voor twee opeenvolgende incasso-rijen in Up to date van `margin-top:-14px` naar `-10px` gezet, gelijk aan de bestaande regel voor een Betaald-rij gevolgd door een incasso-rij.
- Gemeten in headless Chrome met de echte stylesheet: `gapBetaaldIncasso` en `gapIncassoIncasso` zijn allebei -10px (met dezelfde synthetische rijen-opbouw). Vastgelegd in `STANDAARD_WERKAFSPRAKEN` (Weergave en dashboard). Nog niet gepusht.

## 21 december — push `d9e5ae1` en Vercel live

- Op verzoek van Daniel gecommit en gepusht: `d9e5ae1` "Afvalkalender bij account, incasso uit bijlage en dashboardwijzigingen" (24 bestanden) naar `origin/main`; `git pull --rebase` meldde up to date.
- Vercel heeft de deploy opgepakt: `GET https://dw-gskin.vercel.app/api/afvalkalender/instellingen` ging van 404 naar 401 zonder sessie. De nieuwe route bestaat dus nu op de backend; de 404-oorzaak van de mislukte afvalkalenderopslag in de Mac-app is daarmee weg. Niet met een ingelogde productiesessie getest.
- Daarmee zijn ook de 21-decemberwijzigingen (afval-instellingen bij account, incasso Howden, €-tab, Betaald→mail, Even doen, Betaald-spacing, briefje-wording, Hue-customlights) op de hoofdbranch en in de deploy.

## 21 december — Oorzaak afvalkalender-opslagfout: backend niet gedeployed

- De Mac-build van 19:10 bevat de nieuwe frontend die `PUT /api/afvalkalender/instellingen` gebruikt. De Tauri-proxy stuurt alle `/api/` door naar `https://dw-gskin.vercel.app`; daar draait nog commit `6ffcfd1` zonder deze route. `curl` op die URL geeft **404** (HTML), dus de client krijgt geen JSON en toont de fallbackmelding "Opslaan van de afvalkalender-instellingen is mislukt.".
- Lokaal op `localhost:3000` bestaat de route wel: GET met dev-sessie geeft 200 (en de eerdere UI/API-tests met testaccount gaven 200). De tolerantie-wijzigingen (read-fallback, retry, logging) lossen deze 404 niet op.
- Oplossing: deze working tree committen/pushen en door Vercel laten deployen (daarna de Mac-app opnieuw gebruiken), of de Mac-app tegen een lokale backend bouwen met `GSKIN_BACKEND_URL`. Niet gepusht. Dev-server op verzoek van Daniel gestart op http://localhost:3000.

## 21 december — Mac-build 19:10 (briefje-wijziging)

- `npm run desktop:build` opnieuw geslaagd; daarna `/bin/sh scripts/install-mac-app.sh` met extra toestemming (de sandbox blokkeerde `mktemp` in `/Applications` opnieuw). `/Applications/Gskin.app` is nu van 21 december 19:10, 24 MiB, `codesign --verify --strict` OK.
- Deze build bevat de "briefje ... klaargelegd"-wijziging van Sam en de eerder genoemde 21-decemberwijzigingen. Nog niet gepusht.

## 21 december — Sam zegt "briefje" in plaats van "reminder"

- Vaste gesproken tekst bij openstaande acties in `GskinVooruitzicht.tsx`: "Ik heb een briefje voor je klaargelegd." (meervoud: "N briefjes ... klaargelegd"), gevolgd door de bestaande afzender/actietitel. Variabele `openRemindersTekst` heet nu `openBriefjesTekst`.
- `spreektekstInstructie` en `STANDAARD_WERKAFSPRAKEN` zeggen nu dat Sam een voorbereide actie een "briefje" noemt en het werkwoord "klaarleggen" gebruikt, nooit "reminder". De validator `leesSpreektekst` accepteert "klaargelegd" nu ook als klaarzet-formulering (en blijft "klaargezet" accepteren).
- De fonetische reminder-rewrite ("rie-maindur") in `scripts/voice-worker.py` is verwijderd. De opgeslagen persoonlijke werkafspraken zijn nog de oude scaffold en normaliseren naar de bijgewerkte standaardtekst; geen eigen secties overschreven.
- Getest: `npx tsc --noEmit` en een geïsoleerde check dat `leesSpreektekst` "Ik heb een briefje voor je klaargelegd." accepteert. Geen audio/browser-test gedaan. Nog niet opnieuw gebouwd of gepusht.

## 21 december — Mac-build 18:54

- `npm run desktop:build` geslaagd: Vite-frontend (3362 modules, 2,58 s) en Tauri release (16,42 s), bundel 24,26 MiB, ad-hoc getekend.
- De installatiestap werd eerst door de sandbox geblokkeerd (`mktemp` in `/Applications`: Operation not permitted); daarna met extra toestemming `/bin/sh scripts/install-mac-app.sh` gedraaid. `/Applications/Gskin.app` is nu van 21 december 18:54, 24 MiB, `codesign --verify --strict` OK, bundle-id `me.danwet.gskin`.
- Bevat de 21-decemberwijzigingen uit de working tree: afval-instellingen bij het account + opslagfix, incasso Howden uit de PDF-bijlage/`inboxLaten`, €-tab standaard op Declaraties, Betaald opent de onderliggende e-mail, "Even doen" alleen bij post-its, Betaald-spacing gelijk aan Incasso gepland, plus de Hue-customlights-wijzigingen die in de working tree stonden.

## 21 december — Afvalkalender opslaan hield een 503

- Melding "Opslaan van afvalkalender-instellingen is mislukt" kwam uit de PUT-route. De fout was niet te reproduceren: een PUT met Daniels sessie gaf 200 (proefwaarden daarna verwijderd) en via de UI met een testaccount lukte opslaan ook (GET/PUT 200). De dev-server was na eerdere tests gestopt en is opnieuw gestart.
- De opslag is toleranter gemaakt: `bewaarAfvalInstellingen` valt bij een mislukte lezing van de vorige rij terug op de volledige formulierinvoer in plaats van te falen; `supabaseWriteJson` krijgt één extra poging en de UI herhaalt de PUT één keer bij een 503. De route logt de echte fout nu met `console.error`.
- Getest: `npx tsc --noEmit` en PUT/GET met testaccount → 200. Testrijen en de door de test gewijzigde `agent:run-status` zijn hersteld; geen afval-instellingenrij in Supabase na de test. Nog niet gepusht/gedeployed.

## 21 december — Tussenruimte Betaald gelijk aan Incasso gepland

- In `app/globals.css` kregen de Betaald-rijen in Up to date dezelfde `margin-top:0` voor `.bestelling-supplier-rij` als de incasso-rijen (voorheen 4px). Daardoor is de afstand van "Betaald" tot de leveranciersnaam (bijv. DeepSeek) gelijk aan die van "Incasso gepland" tot PayPal.
- Vastgelegd in `STANDAARD_WERKAFSPRAKEN` (Weergave en dashboard). Getest met `npx tsc --noEmit`; de CSS-wijziging is niet in een browser gemeten. Nog niet gepusht/gedeployed.

## 21 december — "Even doen" alleen bij post-its

- Het kopje "Even doen" in de middenkolom wordt nu alleen gerenderd als `GskinVooruitzicht` post-its heeft (`acties.length > 0`). `GskinVooruitzicht` meldt dit via de nieuwe optionele prop `onHeeftActies`; `TodayView` zet daarmee de zichtbaarheid van de `<h2>`. De envelopknop blijft altijd staan.
- Vastgelegd in `STANDAARD_WERKAFSPRAKEN` (Weergave en dashboard). Getest: `npx tsc --noEmit`; headless Chrome met Gskin 2-skin en lege testaccount: geen "Even doen"-kop meer en de knop "Inbox openen" staat er nog. De positieve tak (post-its aanwezig → kop zichtbaar) is niet apart in de browser getest. Testaccount/status daarna opgeruimd; nog niet gepusht/gedeployed.

## 21 december — Betaling opent de onderliggende e-mail

- In `ShipmentsPanel.tsx` openen de rijen in het **Betaald**-blok nu de bronmail via `GskinMailDocument` in het documentvel (sleutel `betaling:<conversationId>`), net als incasso's. Voorheen openden zij `BestellingDialog`, de sheet die van onderaf omhoogkomt.
- De betaalgroepering onthoudt daarvoor het nieuwste onderliggende `MailAssessment`; de Betaald-rij draagt het item zelf. Bestellingen (zendingen, trials en niet-betaalde aankopen) gebruiken nog steeds `BestellingDialog`.
- Vastgelegd in `STANDAARD_WERKAFSPRAKEN`. Getest met `npx tsc --noEmit`; niet in de browser getest (een live inbox-load zou de herstelstappen op de echte state triggeren). Nog niet gepusht/gedeployed.

## 21 december — €-tab opent op Declaraties

- De contexttab € (intern `Declareren`) start nu standaard op de subtab **Declaraties** en zet die ook weer aan wanneer je de €-tab opnieuw kiest. Zorg blijft de tweede subtab en is nog gewoon te kiezen.
- Vastgelegd in `STANDAARD_WERKAFSPRAKEN` (Weergave en dashboard). De opgeslagen persoonlijke werkafspraken van Daniel zijn de oude lege scaffold en normaliseren nog steeds naar de standaardtekst; er zijn geen eigen secties overschreven.
- Getest: `npx tsc --noEmit`; headless Chrome met Gskin 2-skin: eerste klik op € → `aria-selected` op Declaraties, Zorg kiezen werkt, na Backlog en opnieuw € staat Declaraties weer geselecteerd. Daarna testaccount en de gewijzigde `agent:run-status` teruggezet (live state ongemoeid). Nog niet gepusht/gedeployed.

## 21 december — Incasso Howden uit PDF-bijlage

- Oorzaak: `meldtIncasso`/`isOnvoorwaardelijkeIncasso` keken alleen naar de eerste 3000 tekens. De incassomededeling van Howden staat in de PDF-bijlage (`Machtigingsnota`, rond teken 5100–5700): “doorlopende automatische incasso … wordt omstreeks 04-01-2027 geïncasseerd … Totaal te voldoen € 128,65”. Daarnaast blokkeerde `factuurInMail` (o.a. “Factuur 19679742” en “factuur in de bijlage”) de incassovlag, omdat de mail niet letterlijk “u hoeft niets te doen” zegt. Het model had de kaart al waiting/“Incasso”/“Automatische incasso rond 4 januari” gegeven, maar `incasso`, `incassoDate` en `invoice` bleven leeg → geen datum op de tijdlijn.
- Nieuw: `meldtIncassoRuim` scant de hele tekst inclusief bijlagen, maar wordt alleen gebruikt als het model waiting/“Incasso” koos (anders wordt een offerte met optionele incassomachtiging ten onrechte incasso). `buildAssessment` laat die modelkeuze zwaarder wegen dan de losse factuurvermelding en zet bij elke herkende incasso `paymentAdvice` op “Je hoeft niets te doen; automatisch afgeschreven” zodat `normaliseerIncasso` hem niet terugdraait. `herstelZuivereIncassos` herstelt bestaande kaarten zonder factuurgegevens die waiting/“Incasso” zijn en waarvan de brontekst (ruim) een incasso meldt.
- `bevatLeesdocumentenBijIncasso` + `inboxLaten`: een incasso met meerdere bijlagen (of “goed door te nemen”) blijft in de inbox; `magIncassoArchiveren` slaat hem dan over. Howden blijft dus staan voor de premie 2027, terwijl de incasso op de tijdlijn komt.
- Getest: `npx tsc --noEmit`; oude detectie blijft false voor Howden, `meldtIncassoRuim` true; geïsoleerde herstelrun op een tijdelijke kopie van `dw_agent_state` (live Supabase niet aangetast): Howden → `incasso` true, `incassoDate` 2027-01-04, `invoice` €128,65 / HowdenNL Particulieren, `inboxLaten` true, `magIncassoArchiveren` false. Een gesimuleerde `buildAssessment` met de bewaarde modelkeuze geeft hetzelfde resultaat en overleeft `normaliseerIncasso`. Nog niet gepusht/gedeployed en niet in de Mac-build; de bestaande Howden-kaart wordt bij de volgende inbox-laad met de nieuwe code hersteld.

## 21 december — Afvalkalender-instellingen bij het account

- Oorzaak van de ontbrekende afvalkalenderpost op een ander apparaat: `afvalUrl`, `afvalPostcode`, `afvalHuisnummer` en `afvalBakken` stonden alleen in `localStorage` (`brief-settings`), dat per browser verschilt. Ze staan nu per account in Supabase (`dw_user_state`, sleutel `afval-instellingen:<userId>`) via `GET`/`PUT /api/afvalkalender/instellingen` (`lib/afval-instellingen.ts`, `app/api/afvalkalender/instellingen/route.ts`).
- Bij openen laadt `AppProvider` de accountinstellingen. Een bestaande, afwijkende lokale keuze wordt eenmalig naar het account gemigreerd; daarna worden de vier afvalvelden uit `localStorage` verwijderd. `loadSettings`/`saveSettings` lezen en schrijven die velden niet meer. Instellingen → Thuis → Afvalkalender slaat server-side op; het scherm vult later binnenkomende accountwaarden in zolang er niets is getypt. Een lege standaardwaarde in localStorage migreert niet (voorkomt dat een lege browser een ingesteld adres overschrijft).
- Getest: `npx tsc --noEmit`; API met tijdelijke sessie/testdocument: leeg → PUT → GET, 400 bij ongeldige bakken, 401 zonder sessie; testdocument daarna verwijderd. Headless Chrome met tijdelijke sessie: lokale adreskeuze → accountmigratie en verwijdering uit localStorage; lege browseropslag + herladen toont adres en bakken uit het account; opslaan via de knop schrijft naar de server en laat geen afvalvelden in localStorage achter. Na de migratieguard-wijziging de migratie opnieuw bevestigd.
- Niet gepusht/gedeployed; op de gedeployed website (Vercel) is dit nog niet actief. Geen build.

## Briefing en Sam — herstel

- Sam vermeldt ook werkelijk ongelezen nieuwe mail buiten de reminders via de bestaande inbox-leesstatus, met het aantal en maximaal drie afzenders. Afgehandelde, gearchiveerde en bewaarde mail en reeds opgestelde reminders tellen niet dubbel. Bij een leeg canvas kan Sam deze berichten automatisch en handmatig noemen.

- Sam spreekt over reminders (Engelse uitspraak via fonetisch ‘rie-maindur’): bij openstaande acties zegt zij “Ik heb een reminder voor je gemaakt.” of het werkelijke aantal reminders, gevolgd door de beschikbare afzender en actietitel.

- Achtergrondgeneratie pauzeert tijdens live Sam-spraak; de briefing krijgt voorrang op voorverwarmde meldingen. De wachtstatus is zichtbaar bij het lijnenspel. Native AVAudioPlayer getest met het gekozen bestaande testfragment (start=1, status=1). DeepSeek wordt alleen in de synthese fonetisch als ‘diep-siek’ aangeboden; uitsluitend de cache van teksten met die naam wordt vernieuwd.

- De fonetische aanpassing van sorry/sorrie is teruggedraaid omdat deze slechter klonk. De gewone uitspraak blijft behouden en alleen de betreffende audiocache wordt vernieuwd.

- Oorzaak verkeerde/stille audio: de persistente Python-worker schrijft na iedere binaire WAV een newline; Rust consumeerde deze niet en controleerde het antwoord-ID niet. De aanvraag/antwoordcyclus is nu geserialiseerd, het afsluitteken wordt gelezen, ID's worden gecontroleerd en geannuleerde frames kunnen niet als volgende briefing worden gebruikt. Audio-cacheversie naar 3 zodat oude mogelijk verwisselde fragmenten nooit opnieuw worden gebruikt. Twee Rust-regressietests geslaagd.
- Native macOS-afspelen via AVAudioPlayer (`briefing_spraak.m`, `/native/sam/afspelen`, `/native/sam/afspeelstatus`); de bestaande WAV-cache blijft in gebruik. Hiermee werkt Sam ook zonder een webklik of WebKit-autoplaytoestemming. Op de Mac spreekt Sam een nieuwe bevestigde briefing eenmaal vanzelf, met handmatig herhalen via het lijnenspel. Dezelfde native speler wordt gebruikt voor nieuwe-mailmeldingen. Bij een spraakfout wordt eenmaal opnieuw geprobeerd; de Mac heeft geen bel-fallback meer, web behoudt de bel. De inbox initialiseert de nieuwe-maildetectie ook wanneer de eerste ingeladen lijst leeg is.
- Algemene urgente mailmeldingen noemen nu de afzender, waarschuwingen bovendien het onderwerp en de bekende reden. De herschrijfvalidatie weigert tekst zonder de expliciete afzender. Bij nog openstaande kaarten kan het lijnenspel geen lege/alles-afgehandeld-melding kiezen; een wachtende of lopende afrondingsmelding wordt geannuleerd zodra er weer een kaart staat.
- TypeScript, Cargo check, Rust-frame-tests en de fictieve waarschuwingstest zijn geslaagd. Nog niet getest in de geïnstalleerde Mac-app; nieuwe build nodig.

## 20 december — Voice-fundament fase 1/2 (persistente worker, engines, prefetch, normalisatie)

- Nieuwe persistente voice-worker `scripts/voice-worker.py` (JSON-regels + binaire WAV-frames over stdin/stdout; geen tijdelijk WAV-bestand per aanvraag) plus Nederlandse tekstnormalisatie in `scripts/voice-text.py`. `src-tauri/src/sam.rs` is herschreven: `Engine` v3/v2, één langlevende worker per engine met model-prewarm en conditionals-cache per expressie, `/native/sam/warmup`, prioriteit live/prefetch (prefetch krijgt 409 terwijl live draait), annulering via cancel-frame + stopvlag, logbestanden `sam-v3-worker.log`/`sam-v2-worker.log`, en een volledige cache-sleutel (tekst + engine + model/revisie + referentiehash + stemparameters + preprocessingversie; `x-gskin-cache`-header op het antwoord).
- Direct gemeten via de worker: V3 eerste aanvraag 4,32 s, tweede 3,55 s (model blijft geladen; de oude one-shot deed 10,7–20 s); annuleringslatency V3 2,20 s (tussen segmenten). V2 eerste aanvraag 2,77 s, tweede 0,74 s, annulering 0,93 s.
- V2-omgeving staat klaar in `~/Library/Application Support/Gskin/V2` (venv + HF-cache, samen ~7 GB) en de enginekeuze bestaat in de code (`lib/voice-engine.ts`, `gskin-voice-engine-v1`, standaard V3). De V2/V3-keuze is zichtbaar onder Instellingen → Assistent. Alleen geïnstalleerde modellen zijn selecteerbaar; de keuze wordt lokaal bewaard en oude prefetch-taken worden gestopt. `speelSam` stuurt de engine mee en de audiocache is per engine gescheiden.
- V2-zinssamenvoegingsbug omzeild: de worker synthetiseert per zin/clause met behoud van leestekens in plaats van `merge_short_sentences` uit chatterbox-mlx 1.3.3. Whisper-verificatie: 01/03/05/09/10 zijn nu volledig (bijv. “Goed nieuws…” 5,66 s in plaats van 1,36 s; “Let op…” 6,89 s volledig na de normalisatiecorrectie).
- Nederlandse tekstnormalisatie voor V2: bedragen, datums, tijden, afkortingen en kleine getallen naar spreekvorm; lange referentienummers en persoonsnamen blijven exact. Voorbeelden: “€ 844,24” → “achthonderd vierenveertig euro en vierentwintig cent”; “29 december 2026” → “negenentwintig december tweeduizend zesentwintig”. V3 krijgt deze normalisatie bewust niet, zodat zijn stemgedrag identiek blijft.
- Achtergrondgeneratie: `lib/sam-prefetch.ts` voert lage-prioriteit prefetch-aanvragen uit (`prioriteit:"prefetch"`), serieel, met retry bij 409 en annulering per bron wanneer tekst/stem/engine wijzigt. `BriefBubble` prefetcht de briefingtekst en de lege-briefingvarianten; `AppShell` prewarmt de nieuwe-mail- en alles-afgehandeld-varianten; `SamInstellingen` prefetcht varianten direct na opslaan. Klikken op het lijnenspel start dan uit de reeds gemaakte cache. Verouderde achtergrondgeneratie wordt geannuleerd en kan nooit als verouderde audio worden afgespeeld.
- Behoud: V3-engine, stemprofielen, karakterinstellingen, emotionele registers en lijnanimaties zijn niet gewijzigd; op web blijft de bel bestaan.
- Mac-build 22:29 bevat dit fundament. Echte app-test na herstart: de native route startte de persistente V3-worker (`sam-v3-worker.log`), de prefetch van bekende meldingen schreef nieuwe cachebestanden (238–280 KB) zonder afspelen en zonder UI-blokkade; de eerste prefetch-aanvraag vond een IPC-newlinebug (Rust schreef de JSON-regel zonder newline), die is hersteld en opnieuw gebouwd. Kliklatentie met voorbereide audio is architectonisch een cache-hit (bestand lezen + decoderen, geen modelcall), maar niet akoestisch gemeten. De fase-3-schedulingbenchmarks zijn na de koerswijziging niet afgerond en uitgesteld.

## 20 december — Karakter assistent

- Instellingen → Assistent heeft een tekstvak **Karakter** met eigen opslagknop. Het karakter wordt lokaal bewaard (`gskin-sam-karakter-v1`, max. 60.000 tekens) en bepaalt de toon en woordkeuze bij het genereren van de briefingtekst, de gesproken briefing en de lege-briefingzinnen. Bij een bestaande briefing wordt het karakter als stijlblok aan de modelinstructie toegevoegd; feiten, waarheidsregels en JSON-indeling blijven leidend. De gegenereerde briefingtekst wordt zowel getoond als door Sam voorgelezen.
- `lib/sam-karakter.ts` beheert opslag, wisselende keuze en lokale generatie van lege-briefingvariaties (`gskin-sam-leeg-varianten-v2`, gekoppeld aan de exacte karaktertekst). Bij het opslaan van een karakter, en op de achtergrond wanneer er op de Mac geen briefing klaarstaat, vraagt de app qwen2.5:3b via Ollama om vijf Nederlandse variaties op “Heyy ik heb nu even niks voor je. Sorrie...”, passend bij het karakter en de rol van persoonlijke assistent. De Assistent-instellingen tonen de gegenereerde zinnen; het lijnenspel kiest bij iedere klik op een lege briefing de volgende variant. Zonder bruikbare varianten blijft “Heyy ik heb nu even niks voor je. Sorrie...” als terugval bestaan. De oude variantencache (v1) wordt niet meer gebruikt, zodat de voorbeelden opnieuw met de nieuwe basiszin worden gegenereerd.
- Prompt, schema en filtering staan in `lib/agent/spreektekst.ts`; `lib/agent/lokaal-vooruitzicht.ts` herkent de variantenmodus en geeft het karakter door aan de tekstmodi. Emoji, dubbele of niet-passende uitvoer worden eruit gefilterd; vraagtekens mogen voor een echte vraag. Getest met `npx tsc --noEmit`, een geïsoleerde opslag-/prompt-/parsercheck en een echte lokale qwen2.5:3b-generatie via Ollama (vijf bruikbare varianten bij een warm karakter en bij standaardkarakter). De Mac-app is op 20 december 19:49 gebouwd en geïnstalleerd; het Assistent-scherm en de native `/native/ollama/chat`-route zijn nog niet handmatig in de geïnstalleerde app getest.
- Leestekens zijn expliciet vastgelegd voor agentreacties: `spreektekstInstructie`, `samVariantenInstructie` en de briefingprompts in `lokaal-vooruitzicht.ts` vragen punten, komma's, uitroeptekens en vraagtekens bewust en natuurlijk te gebruiken, omdat die de pauzes, intonatie en klank van Sam bepalen. Ook vastgelegd in `STANDAARD_WERKAFSPRAKEN` onder Briefing en Klaargezet (Instellingen → Agents → Persoonlijke voorkeuren). De opgeslagen werkafspraken van de gebruiker bevatten alleen de oude standaardtekst en worden via normalisatie automatisch naar de nieuwe standaard omgezet; er zijn geen eigen secties overschreven.
- Karakterveld verruimd: `KARAKTER_MAX` / `SAM_KARAKTER_MAX` staat op 60.000 tekens, het tekstvak is 10 regels hoog met minimumhoogte 240px. De volledige aangeleverde Samantha-tekst (21.227 tekens) getest op opslag, prompts en echte qwen2.5:3b-generatie. Het karakter wordt niet meer in het user-bericht gedupliceerd; bij een karakter boven 2500 tekens gebruikt Ollama `num_ctx: 16384` en geldt een timeout van 90 seconden (ook in de native proxy). Voorbeelden en namen in de karaktertekst worden expliciet als stijlvoorbeeld, niet als feit, behandeld. Echte test: vijf ruwe varianten (drie unieke na dedupe) in ca. 19 sec. koud, en een geldige briefingtekst in ca. 1,8 sec. warm. De Mac-app is op 20 december 20:07 opnieuw gebouwd en geïnstalleerd; de opgeslagen karaktertekst in de app is nog de oude korte waarde totdat de nieuwe tekst wordt geplakt en opgeslagen.
- Seedveld in Assistent aangepast: het vak **Stemvariatie (seed)** is nu een tekstveld met cijferinvoer (0–999999, maximaal 6 cijfers) dat leeg te maken is en waarin je direct een nieuw nummer kunt typen; bij leeg verlaten herstelt het de huidige waarde. Geladen stemvarianten en ‘Herstel originele stem’ synchroniseren het seedveld. Opgenomen in de build van 20:07.

## 20 december — Gesproken nieuwe-mailmelding op de Mac

- Op de Mac vervangt een gesproken Sam-melding de bel bij nieuwe mail. `lib/sam-melding.ts` bevat zeven variaties op “Hé, een nieuwe mail. Ik kijk even of jij er iets mee moet en anders laat ik het weten.”, roteert ze via `gskin-sam-mail-melding-v1` en spreekt ze met de actieve Sam-stem via `speelSam`. Op web blijft de bestaande bel.
- `lib/sam-stem.ts` houdt bij of Sam al spreekt (`isSamSpraakBezig`); de mailmelding wacht daarop zodat een lopende briefing niet wordt afgebroken of overlapt. Bij een fout valt de melding terug op de bel. `lib/desktop-notify.ts` zet de systeemnotificatie op de Mac op stil, zodat er geen dubbele klank is. Aanroepen komen uit `AgentInbox.tsx` en `use-notificaties.ts`.
- Opgenomen in de Mac-build van 20 december 21:23; nog niet met een echte nieuwe mail in de app getest.

## 20 december — Gesproken afronding na laatste post-it

- `lib/sam-melding.ts` bevat nu ook zeven variaties op “Zo, alles afgehandeld! Je bent helemaal bij. Tijd voor koffie.”, met eigen rotatie via `gskin-sam-alles-afgehandeld-v1`. Ze worden gedeeld via dezelfde Sam-spraakwachtrij als de nieuwe-mailmelding (wacht tot Sam vrij is, geen dubbele meldingen).
- `GskinVooruitzicht.tsx` roept `speelAllesAfgehandeldMelding()` op de Mac aan wanneer er eerst post-its waren (`heeftActies`) en het canvas daarna bevestigd leeg is (`bevestigdLeeg`). Bij een eerste lege opening of een laadfout wordt niets gezegd; op web is dit een no-op. Geen bel-fallback.
- Nog niet gebouwd of in de Mac-app getest.

## 20 december — leeg Even doen-canvas

- Illustratie vervangen door `Wavy Screen Workspace with Plant and Coffee.png`, 1536 × 1024, zonder zichtbare tekst. De ondoorzichtige achtergrond wordt zacht gemaskeerd en mengt met beide thema’s.

- `GskinVooruitzicht.tsx` gebruikt de bestaande post-itselectie als bron voor `GskinEmptyCanvas.tsx`. De illustratie verschijnt uitsluitend bij een bevestigd leeg canvas; een eerder bevestigde lege toestand blijft staan tijdens een reguliere synchronisatie totdat er daadwerkelijk een nieuwe post-it is. De eerdere tekst “Niets vraagt nu je aandacht.” is verwijderd.
- `public/focus-helemaal-bij.png` is de originele transparante illustratie (1536 × 1024). Het element centreert op 65% van de middelste kolom, boven de gemeten tijdlijnruimte. Dark mode licht uitsluitend het tekstgebied iets op. De overgang gebruikt AnimatePresence (laatste post-it 180 ms uit, illustratie 900 ms fade/97→100%, bij nieuwe post-it 250 ms uit), met reduced motion. Beide Gskin 2.0-skins delen de implementatie; de OpenUI-preview wijzigt de canvasstate niet.
- TypeScript en de Tauri-frontendbundel zijn geslaagd; PNG in de bundel is byte-identiek met het origineel. Light/dark visueel gecontroleerd in een geïsoleerde Chrome-fixture. De volledige live dashboardflow en geïnstalleerde Mac-app zijn nog niet getest. Geen push of nieuwe geïnstalleerde Mac-build.

## 20 december — Sam, lokale stem 20

- Huidige opgeslagen stemwaarden staan onder Sam. Proefsliders omvatten expressiviteit, tekststuring (CFG), aparte afspeelsnelheid, temperatuur, herhalingsstraf, minimumkans (min-p), top-p, zinspauze en seed. Oude opgeslagen stemmen krijgen de originele Chatterbox-defaults voor de nieuwe waarden. Elke sliderwijziging forceert de volgende proefgeneratie; ongewijzigd herhalen blijft gecachet. De snelheid is een afspeelparameter, niet de CFG. De spraakgenerator behandelt samengestelde zinnen na verbindende komma’s als afzonderlijke delen, verwijdert onbedoeld lange modelstiltes en voegt de ingestelde pauzes toe. Lokale transcriptietest bevestigde dat “dus vandaag kun je rustig aan doen” aanwezig is. TypeScript, Cargo en de cachetest zijn geslaagd.

- Assistent-scherm: tien laatst opgeslagen unieke namen (hoofdletterongevoelig), afspelen naast Sam (opgeslagen stem), bij Testvoorbeeld (actuele proefinstellingen) en bij iedere variant, expliciete opslag en terugzetten via proefselectie. Een ongewijzigde bestaande variant terugzetten en opslaan verplaatst hem naar boven zonder duplicaat. Oude naamloze varianten worden gemigreerd. De snelheidsschuif bedient de afspeelsnelheid (standaard 1×, 0,75–1,25×); CFG blijft behouden per stem. Testaudio wordt maximaal 24 fragmenten in het appgeheugen opgeslagen, op basis van tekst en syntheseparameters, zodat ongewijzigd opnieuw afspelen geen nieuwe AI-generatie vereist. Het tekstvak gebruikt de lavendel selectiestijl. TypeScript en geïsoleerde opslag-/audiocachetest geslaagd. Nog niet opnieuw gebouwd.

- Sam gebruikt Chatterbox Multilingual V3 via MLX-Audio 0.6.12, volledig offline in de Mac-app. De gekozen stem 20 is gebaseerd op het lokale tien seconden lange referentiefragment beginnend bij 9,7 sec van de aangeleverde stemopname. Basisparameters: expressie .4, CFG .3, temperatuur .45, extra zinspauze .45 sec, seed 54. De persoonlijke opname en modelgewichten staan uitsluitend in `~/Library/Application Support/Gskin/Sam` (Python 3.12-venv, Hugging Face-cache, reference.wav), buiten Git en de appbundel. Deze installatie is persistent en onafhankelijk van de tijdelijke stemproeven.
- `scripts/sam-spraak.py` is de generator, door de native Tauri-route in `src-tauri/src/sam.rs` gestart met JSON via stdin. Model blijft offline, audio wordt lokaal geretourneerd als WAV en het tijdelijke bestand wordt opgeruimd. Gegenereerde audio wordt permanent bewaard in `~/Library/Application Support/Gskin/Sam/spraak-cache` op een SHA-256 van tekst + steminstellingen (max. 100 WAV-bestanden); dezelfde tekst met dezelfde stem wordt dus niet opnieuw geanalyseerd of gegenereerd. `lib/sam-stem.ts` cachet daarnaast alle gedecodeerde spraak in het geheugen (max. 24 fragmenten), niet alleen testvoorbeelden. Stop annuleert de generatie of het afspelen. `lib/sam-stem.ts` beheert de lokale opgeslagen instellingen en de Web Audio-weergave.
- Instellingen → Assistent is alleen aanwezig in de Mac-app. Expressiviteit, tekststuring, variatie, pauze en seed zijn als proef aanpasbaar, met eigen testtekst en afspelen/stoppen. Pas Opslaan activeert de instellingen; herstel van een oudere variant laadt eerst een proef. Bij opnieuw opslaan komt deze bovenaan, met maximaal tien laatst opgeslagen benoemde varianten. Stem 20 kan altijd als proef worden hersteld.
- Het lijnenspel spreekt zowel de briefing als de vaste zin met de opgeslagen lokale Sam-stem. Zonder briefing is de vaste zin: “Heyy ik heb nu even niks voor je. Sorrie...”. Op web is het lijnenspel decoratief zonder klikfunctie. De vervallen ElevenLabs-instelling is uit Agents gehaald; geen fallback naar Eva of ElevenLabs vanuit Sam.
- Permanente offline generatie getest met de gekozen stem: 13,23 sec WAV, dezelfde duur als proef 20 maar niet byte-identiek. TypeScript, Cargo check en de lokale opslag-/herordeningstest geslaagd. Nog niet in een nieuw geïnstalleerde Mac-bundel getest of gebouwd; wacht op expliciete buildopdracht.

## Status nu

- Laatste push: `22833db` (23 dec, "Herstel mailafhandeling, aankoopgroepering en Knab-incasso's").
- Nieuwste Mac-build: geïnstalleerd in `/Applications/Gskin.app` (24,73 MiB, 23 dec 19:44; geldig getekend); bevat de mailherstel-fixes, de Knab-splitsing en de Hue-wijzigingen.
- Dev-server: momenteel niet actief (poort 3000 reageert niet). Op 23 dec alleen tijdelijk gestart om de Gmail-previewroute lokaal te controleren en daarna weer gestopt. Niet onnodig herstarten; stoppen/starten alleen op verzoek van Daniel.
- `npx tsc --noEmit` was groen na de laatste codewijzigingen.
- `lib/thuis-verbinding.ts`: de lokale Thuis-detectie via `http://127.0.0.1:47183` draait niet meer vanaf localhost/127.0.0.1 in de browser (dev-preview), omdat de Mac-proxy alleen zijn eigen deployed origin toestaat; dit gaf een CORS-fout in de console. Op de deployed website en in de Mac-app werkt de detectie ongewijzigd.

## 19 december — logingest en lokale Sonos

- Supabase toonde 1,49 GB logingest bij 1 GB Free-plan. Export `~/Desktop/supabase_logs.json` bevatte 1000 succesvolle regels (13m21s): 216 GET dw_tasks, 215 GET dw_task_settings, 197 GET dw_gmail_messages, 136 GET en 40 POST dw_user_state, 67 GET dw_gmail_connections. 985 waren edge-verzoeken. Exacte ingest-bytes per categorie zijn uit deze export niet af te leiden.
- `AtelierRail.tsx`: periodieke taakverversing van 1 naar 30 min, ook bij focus/visibility geen nieuwe periodieke aanvraag binnen het interval. Lokale mutaties en Realtime blijven direct. Supabase-instelling Errors Only is besproken maar niet gewijzigd.
- Sonos uitsluitend zichtbaar op desktop (Thuis en Instellingen). Native proxy bewaart een aan de account gebonden versleuteld Sonos-pakket in de macOS-sleutelhanger, onder `sonos:<backend-origin>`. Eerste keer worden bestaande token en groep eenmalig uit Supabase gelezen; vervolgaanvragen lezen/schrijven die database niet. Server blijft OAuth en Sonos Control API afhandelen met bestaande Vercel-credentials. OAuth opnieuw koppelen via de systeembrowser en lokale callback. De YouTube-coverzoekopdracht vanuit Sonos is verwijderd omdat deze de database benaderde; album- en zenderhoezen blijven beschikbaar.
- Mocktest van de opslag toont 2 migratielezingen, 0 vervolglezingen en accountbinding. Er is nog geen echte Sonos-koppeling met de nieuwe native code getest. Voor gebruik zijn zowel de backenddeploy als een nieuwe Mac-build nodig.
- Hue SVG vult het bestaande kader via preserveAspectRatio slice in beide scènes om dunne zijranden te voorkomen.
- Laatste push was `703f328`; deze wijzigingen en de extra witregel tussen mail en antwoord staan lokaal en zijn nog niet gebouwd of gepusht. Handover bijgewerkt op verzoek van Daniel.

## Postvak op desktop

- De wijzigingen op basis van `Gskin-Postvak-v2.html` staan in `components/GskinVooruitzicht.tsx`, `NieuwsKop.tsx`, `GskinDocumentvel.tsx` en `app/globals.css`. De laatste instructies hieronder gaan voor op de HTML.
- Persoonlijk groepeert op verzenddag met ontvangstdatum als terugval. Backlog (voorheen Overig) behoudt de bestaande classificatie. Bewaard zoekt door alle ingeladen jaren van mail, media en X en herstelt de uitklapstand bij wissen.
- Vlakke rijen zonder hovereffect of chevron. Selectie heeft links 12 px binnenmarge. Het bestaande documentvel ligt boven de post-its, zonder sluitkruisje. Escape en opnieuw klikken op de rij sluiten het vel.
- Klikken **buiten** de OpenUI-preview sluit hem en wordt verder tegengehouden (`preventDefault`/`stopPropagation`), zodat de onderliggende kaart/knop niets doet. Klikken binnen de preview sluiten hem niet meer.
- Bewaard filtert gearchiveerde items eruit (`savedAt && !archivedAt`).
- Onder € blijft Zorg binnen de kolom bij verkleinen. Alleen het actieve totaal staat rechts naast Totaal, met erboven de telling in afzenderstijl. Alleen openstaande declaraties tellen mee, apart per valuta. Bonnetjes zijn uitgaven, de overige items zorgfacturen.
- De €-tab toont achter het 16px euro-icoon het totaalbedrag van alle openstaande declaraties (`declareItems`, bonnetjes + zorgfacturen), per valuta, afgerond op hele euro's zonder decimalen of komma; EUR zonder extra euroteken. Het bedrag staat in de tabtypografie (`<small>`, 12px, gewicht 400, 2px tussenruimte naast het icoon, `top: 1px` zodat het gelijk valt met de tablabels) en erft de tabkleur; het 16px euro-icoon staat verticaal gecentreerd. gedempt als de tab niet geselecteerd is, accentkleur als hij actief is. De €-tab heeft 2px negatieve linkermarge zodat de optische ruimte tussen het Bewaren-icoon en het €-teken gelijk is aan die tussen Nieuws en het Bewaren-icoon. De volgorde van de contexttabs is Thuis, Backlog, Media, Nieuws, Bewaard, €. Zonder bekend bedrag is de teller verborgen. De iconen van Bewaard (`gskin2-context-archive`) en € (`gskin2-context-euro`) staan altijd op stroke-width 2.4; bij selectie wisselen ze alleen van kleur. Alle niet-geselecteerde tabs van de linkerkolom (Thuis, Media, Nieuws, Backlog, Bewaard, € en de subtabs YouTube/Focus, Persoonlijk/X/Replies/DM, Declaraties/Zorg) gebruiken de iets lichtere muted-tint `color-mix(in srgb, var(--atelier-muted) 85%, white)`; geselecteerd is accent.
- De subtabs `Declaraties` en `Zorg` staan onder de actieve €-tab; de actieve tab wordt via `aria-pressed` gevonden (niet meer via de exacte aria-label, die nu het bedrag bevat). Bij Declareren is de subtabrij rechts uitgelijnd tegen de rechterkantlijn van de kolom, zodat `Zorg` op die lijn eindigt. Als de Thuis-tab niet getoond wordt, lijnt de subnavigatie onder Media (`YouTube/Focus`) links uit tegen de kantlijn (`left: 0`); met Thuis-tab blijft die onder Media gecentreerd.
- De paginakop van `/` heet `Focus studio.` (voorheen `Focus dashboard.`), in `AppShell.tsx`, `TodayHeader.tsx` en de standaardwerkafspraken.
- Contextkolom start standaard op `Backlog` zolang de thuisverbinding (Hue/Sonos) nog wordt gezocht; de Thuis-tab is dan nog niet zichtbaar. Zodra Hue of Sonos later beschikbaar komt, verschijnt de Thuis-tab met een animatie en schuiven de tabs rechts ervan naar rechts; de geselecteerde tab blijft geselecteerd. De subtabrij volgt de verplaatste tab via offset-metingen. De actieve tab-onderstreping sluit zonder tussenruimte aan op de horizontale tijdlijnlijn en staat daarmee qua hoogte identiek aan de onderstreping van `Even doen`: de context-tabs hebben `border-bottom: 0` (buttons 44px hoog) en `atelier-focus-agendalijn` staat op `top: var(--gskin2-tabhoogte)`. Het actieve streepje is een `::after` op de tabrij die via `--context-streep-links` en `--context-streep-breedte` (ResizeObserver) met 280ms `cubic-bezier(.2,.8,.2,1)` naar de volgende tab glijdt; bij `prefers-reduced-motion` staat de overgang uit.
- Groepeer op handledAt, daarna payment.paidAt, paidAt of bondatum. Dit is een weergaveregel en verandert geen betaalstatus.
- Geïsoleerde Chrome-test met fictieve data voor archiefzoeken, focusherstel, openen en sluiten, gesimuleerde hover en de oorspronkelijke subtotalen. Na de laatste wijzigingen nog met echte gegevens controleren, vooral € bij smalle vensters en de telling per subtab. De definitieve versie heeft geen sluitkruisje meer.

## Antwoord, concept, doorsturen en nieuwe e-mail (uncommitted)

- Antwoord/concept in OpenUI zit via `MailVoet` in `.gskin2-mail-scroll` onder de e-mail. Het antwoordvak heeft geen eigen vaste hoogte; e-mail + antwoord scrollen samen in het venster.
- Versturen van een antwoord/concept in OpenUI is optimistisch: bij klikken op Verstuur sluit de preview direct (`onActie`), wordt het concept lokaal gewist en het item gearchiveerd, terwijl `/api/agent/send` op de achtergrond draait. Bij een fout wordt het oorspronkelijke item teruggezet en verschijnt een melding via `inbox.setNotice`.
- Antwoordvak: witte achtergrond, geen blauw focuskader of grijze rand om `.atelier-concept-veld`, en een horizontale lijn tussen e-mail en antwoordvak. Openen/sluiten animeert 220ms (`antwoord-omhoog`/`antwoord-omlaag`); tijdens de animatie geen `pointer-events:none` meer (anders sloot een klik op × het hele OpenUI).
- De AI-knop in het antwoordvak is sticky op de hoogte van de eerste regel van het typeveld. Hij corrigeert alleen de zelfgetypte antwoordtekst; handtekening en doorgestuurd blok worden niet naar `/api/agent/spell` gestuurd en blijven als bestaande DOM-nodes staan.
- Sleepvak + Verstuur zitten samen in het sticky onderblok onderin het antwoordvak. Het sleepvak heeft een lijn erboven en 12px marge boven/onder; Verstuur heeft 16px marge boven en 24px eronder, gelijk aan de standaard OpenUI-actieknoppen.
- Compose new email en Doorsturen gebruiken dezelfde OpenUI-layout (`.gskin2-openui-compose`): vaste kop (Aan/CC/BCC/Onderwerp), scrollend bericht met vaste AI-knop, vast attachmentvlak onderin en `Versturen` via portal in `.gskin2-documentvel-acties` buiten de omlijnde `.atelier-mail`-kaart. De onderbalk gebruikt de standaard OpenUI-marges (16px boven, 24px onder, 35px zijmarge).
- Doorsturen gebruikt eerst de opgeslagen berichttekst/headers (`storedMessageForward` in `lib/gmail/store.ts`) en valt alleen terug op de Gmail-API (`doorstuurBron` in `lib/gmail/fetch.ts`). Onderwerp wordt `Fwd: ...`; handtekening staat boven het doorgestuurde blok (`Van/Datum/Onderwerp` + tekst).
- AI-correctie in compose/doorsturen: `[data-handtekening]` en `[data-doorgestuurd]` worden uit de tekst voor de AI gefilterd en daarna onaangeroerd teruggezet; de AI-knop is uitgeschakeld zolang er geen eigen antwoordtekst is getypt.
- Alle sleepvakken zeggen nu “Sleep bestanden hierheen, maximaal 25MB” (`NewMailSheet.tsx`, `AtelierList.tsx`, `InboxGrid.tsx`).
- Paperclip-knoppen: “Bekijk bijlage” én de downloadknoppen in de actierij (bekeuring/scan, declaratie en bijlagen) zijn paperclip-iconen met de bestandsnaam in `title`/`aria-label`. De Verwijderen-knop op e-mails en facturen is nu een prullenbak-icoon (`Trash2`) met `aria-label`/`title` “Verwijderen”. De cirkel rond “Nu” op post-its is dunner gezet: stroke-width 1.85 → 1.5 (opacity .9). De Gmail-knop is een losse ExternalLink-icoonknop links van Bewaren.
- Actievolgorde onder een factuur: Antwoord, Doorsturen, Archiveren, Verwijderen, <marge>, Betaald, attachment(s)/paperclip, Gmail, Bewaren. De marge zit op `.atelier-acties-rechts`; daarbinnen staan Betaald, de paperclip-knop(en), Gmail en Bewaren in die volgorde. Antwoord is primary/actief zolang het antwoordvak open is en Archiveren is dan neutraal. De Betaald-knop verschijnt alleen bij een openstaande factuur en nooit bij een incasso (`!item.incasso`).
- Een geplande incasso onder “Up to date” is klikbaar en opent de OpenUI-preview met de onderliggende e-mail (`ShipmentsPanel.tsx`, `GskinMailDocument`).

## Bestaande infrastructuur

- Backend: Next.js 15 App Router, gedeployed op Vercel (`https://dw-gskin.vercel.app`). De Mac-app (Tauri 2 + WKWebView) gebruikt die backend via een eigen lokale proxy op `http://127.0.0.1:47183`.
- Opslag: Supabase-tabel `dw_user_state` (JSON in kolom `data`, id in `user_id`) via `lib/supabase/kv.ts`. Geen schemamigraties gedaan voor de X-functies.
- Geheimen staan in `.env.local` en in Vercel (o.a. `SOCIALIT_API_KEY`, Supabase-sleutels, YouTube/Google, Sonos, ElevenLabs). Nooit printen of committen. `.env.local` bevat geen `SONOS_*`-secrets; die staan op de server.

## Werkafspraken met Daniel

- Volg `AGENTS.md`: luister letterlijk naar de opdracht, wijzig alleen wat gevraagd is, doe geen aannames over data, hergebruik bestaande componenten/stijlen in plaats van een eigen variant.
- Niet pushen zonder expliciet "push". Niet committen/builden na elke wijziging; Daniel bepaalt dat.
- "build" = `npm run desktop:build` (Mac-app bouwen en installeren in `/Applications/Gskin.app`). "build en push" = bouwen, committen, `git pull --rebase`, pushen.
- De dev-server niet onnodig herstarten.
- **Nooit audio afspelen in headless-Chrome-tests.** Gebruik `--mute-audio` of test zonder geluid; eerdere tests lieten per ongeluk "Never Gonna Give You Up" op Daniels speakers horen.
- Socialit/X-API is betaald (per gelezen post/DM). Geen onnodige live calls, geen echte DM's sturen als test, lage limits en caches respecteren.
- Daniel werd eerder geïrriteerd door standaard Vercel-deploy-opmerkingen. Werk `handover.md` na iedere wijziging bij en meld kort dat dit is gebeurd. Daniel heeft liever die status dan een standaardmelding als “Typecheck groen”; noem typecheck alleen als hij erom vraagt of als die faalt.

## Belangrijkste keuzes

- **Gskin 2.0** is de hoofdskin (`data-gskin-skin="gskin2"`); skins `minimal` en `cards` blijven bestaan. Schrijfwijze is **Gskin**.
- **Media** is alleen YouTube. **Nieuws** heeft subtabs: **Persoonlijk** (persoonlijke nieuwsbrieven/info-mails), **X** (X-logo, Following-timeline), **Replies** (alleen reply-icon, geen woord), **DM**.
- De Nieuws-subtabbladen blijven na eerste bezoek gemonteerd (verborgen), net als Media. Wisselen van subtab of hoofdtab herlaadt de lijsten niet en toont geen laadmelding als de data al in de client staat.
- Rode stippen: achter een DM-gebruiker bij ongelezen DM's; achter **DM** bij ongelezen DM's; achter **Persoonlijk** bij ongelezen persoonlijke mails; achter **Nieuws** bij ongelezen persoonlijke mails óf ongelezen DM's.
- **X-timeline ververst alleen handmatig** (en bij eerste laden zonder cache). Geen 2-minutenpolling. Server-cache `x-timeline-v3:<userId>` wordt gebruikt zolang die bestaat; **Vernieuwen** forceert een nieuwe fetch (12 s marge).
- **Replies en DM**: server-cache 15 minuten. Een native achtergrondtaak in de **Mac-app** (Rust, `setup` in `src-tauri/src/main.rs`) roept elke 15 minuten `/api/x/dm?force=1` en `/api/x/replies?force=1` aan met de sessiecookie, ongeacht welk tabblad open is, en stuurt daarna `gskin2:x-periodiek-ververst` naar de webview. Geen server-cron. Stopt zodra de Mac-app dichtgaat. **Mobile/website doen geen automatische X-calls**: DM wordt daar pas geladen bij openen van het DM-tabblad; nergens draait daar een 15-minutenpolling.
- **X-video's**: Socialit levert bij X-video's alleen een thumbnail-JPG als `media.url`. `lib/x/tweet-result.ts` (`verrijkXVideos`) haalt via het gratis publieke `https://cdn.syndication.twimg.com/tweet-result` de echte MP4-URL op. Dit wordt toegepast op nieuwe timelines/replies/tweetdetails én op bestaande cache-resultaten (cache wordt teruggeschreven). Geen betaalde X-calls hiervoor.
- **X-kaarten**: klik op kaart of afbeelding opent de tweetpreview (OpenUI-documentvel). In de preview opent klik op een afbeelding een lokale popup-overlay met dropshadow bovenop de preview (`XAfbeeldingPreview` als provider/overlay), geen extra OpenUI-laag. Escape/klik ernaast sluit alleen de afbeelding.
- **Schrijfregel**: `netteTweet` in `lib/schrijfregel.ts` wordt gebruikt voor tweetteksten, quotes, reacties en poll-opties: emoji eruit, all-caps/titelstijl naar zinsstijl, namen/merken/afkortingen behouden, links/mentions/hashtags en regeleinden intact, HTML-entiteiten gedecodeerd. Gewone lopende zinnen blijven ongemoeid.
- **X-video pop-out**: knop onder elke speelbare X-video, zowel op kaarten als in de OpenUI-preview. Mac-app: eigen Tauri-venster `x-video-popout` via `POST /native/x-video-popout` (randloos, always-on-top, beeldverhouding vergrendeld op breedte/hoogte van de video, sleepgreep bovenin, sluitknop, native videobediening). Popout-pagina is `app/api/x/video-popout/route.ts`, geladen via `/start/{nonce}?next=/api/x/video-popout?...` op `localhost`. Status/toggle via `/native/x-video-status` en `/native/x-video-bediening`. Browser: Picture-in-Picture waar beschikbaar, anders popupvenster.
- **Media-icoon naast Nieuws** verschijnt zolang een X-video actief is (ook in popout) en togglet play/pause met dezelfde iconen/werking als de Media-knop naast Media. Status in `lib/x-video-status.ts`. De play/pauze-icoontjes op de Media- en Nieuws-tab erven de tabkleur (`color: inherit`): accent bij geselecteerd, de lichtere grijstint bij niet-geselecteerd.
- **Ingebedde Mac-speler**: de native spelerpagina gebruikt bij `desktop ingebed` dezelfde 13px radius zonder schaduw als de kaartplaceholder (`html.desktop.ingebed #kader` + `rounded-[13px]`), zodat er bij de ronde hoeken geen zwarte rand van de placeholder onderdoor zichtbaar is.
- **YouTube-popout** draait bewust op `http://localhost:<port>`, niet op `127.0.0.1`: YouTube's JS API/embed weigert een IP-origin. De hoofdapp blijft op `127.0.0.1` (localStorage blijft behouden). Popout: randloos/transparant/16:9, eigen controls, CC-knop links naast volume (standaard uit, via `loadModule/unloadModule('captions')`), controls verbergen na ~2,8 s en direct bij muis verlaten, terug bij muisbeweging; pauzeren houdt ze zichtbaar. Voortgang en speelstatus gaan via `/native/youtube-voortgang` en `/native/youtube-spelerstatus` naar de hoofdapp; de Media-knop naast Media bedient de popout via `/native/youtube-popout/bediening`.
- **YouTube-lijst**: de standaardlijst gebruikt eerst opgeslagen abonnementen (24u cache in `dw_user_state`, key `youtube-abonnementen:<user>`), daarna RSS-feeds en fallback-kopieën; bij API-fout vallen video's terug op RSS-metadata (`lib/youtube.ts`) en de laatst geladen lijst (`youtube-standaard:<user>`). De client stuurt kanaal-ID's uit de bestaande lijst mee als `kanalen`-fallback. Werkt daardoor ook zonder leesbaar/werkend token; bij een onleesbaar token volgt “Koppel YouTube opnieuw via Account.”.
- **Auth-sessie bij netwerkfout**: `refreshGoogleAccessToken` vangt netwerkfouten/time-outs (12s) af en geeft `null` terug; de `jwt`-callback in `auth.ts` vangt fouten op en houdt de sessie dan in stand. Voorheen gooide een mislukte refresh een `JWTSessionError` en werd de sessiecookie gewist (401).
- **YouTube-markering**: de laatst bekeken video heeft altijd een rood play-pijltje (ook na volledig bekijken). `MediaLijst` zet direct een lokaal voorlopig kijkmoment zodra een nieuwe video actief wordt (`spelendId`), zodat na auto-next de rode markering meteen naar de nieuwe video springt.
- **Focus-personalisering**: `lib/youtube-leren.ts` weegt afkijken zwaarder (1.45 vs max 0.75), bewaart recente interesses 7 dagen voor de rangschikking (12 uur zichtbaarheid ongewijzigd), en `schoonKijkprofiel` filtert oude ruistermen/stopwoorden (zoals `your`, `when`, `reaction`, `giving`, `where`, `cking`) bij inlezen en leren. Query's: eerst like-kanalen, dan sterkste kanaal + ankerterm + 1-2 frase-query's (bijv. `joker`, `joker silence`, `joker speech`); een losse dislike van een onderwerpvideo beschermt sterke onderwerptermen niet meer weg. Focus-drempels: kanaal 3, term 1.4; alleen relevante abonnementsvideo's en like-matches tellen mee. `lib/youtube-aanbevelingen.ts` cachet per query 6 uur (max 30 queries) en wisselt resultaten af. `kanaalId` gaat nu ook mee via de Mac-speler (`src-tauri/src/main.rs` + `components/YouTube.tsx`) en extra RSS-uploads van gekeken kanalen worden ook gevonden via kanaal-ID's uit zoekresultaten. De client-broncache is versie 11. `recenteFocus` houdt de persoonlijke volgorde vast in plaats van opnieuw op datum te sorteren.
- **Sonos mute**: klikken op mute zet de slider op 0% en onthoudt het gekozen volume; unmute zet de slider terug en stuurt ook het Sonos-volume terug. De slider is uitgeschakeld zolang gedempt.
- **Up to date/betalingen**: `detectPayment` weigert openstaande facturen, herinneringen, “geen betaling ontvangen” en factuurnummers als leverancier; `build.ts` zet geen `payment` bij niet-bevestigde facturen. `ShipmentsPanel` verbergt handmatig betaalde facturen (`invoice && (paidAt || handledByUser)`) altijd uit Up to date. Vastgelegd in `lib/werkafspraken-standaard.ts`.
- **Agenda/tijdlijn**: “MORGEN” in de rechterrail klapt de agenda- en todo-items eronder in/uit (standaard open, pijltje ^/v); “Nog te doen”/“Up to date” schuiven mee. Tijdlijnlijn in `KomendeActies` hermeet bij wijzigingen in de rechterkolom en fontladen. De rode tijdlijnlijn volgt de onderkant van het laatste Up to date-item.
- **Sonos**: robuustere client (User-Agent, retries op 429/5xx, lege POST-body, foutlogging). Sonos-tokens/group in Supabase; lokale env heeft geen Sonos-secrets.
- **Incasso/facturen**: classifier houdt facturen/maandfacturen als factuur (`action_needed`), ook bij “wordt automatisch geïncasseerd”; alleen zuivere incasso-opdrachten/meldingen zijn incasso. Bestaande Shave-factuurkaart wordt bij laden hersteld.
- **Mail/Nieuws**: RSS is volledig verwijderd; Nieuws gebruikt persoonlijke nieuwsbrieven/info-mails en X. `netteTitel` wordt gebruikt voor mail-/artikeltitels en video's.

## X/Socialit-koppeling en kosten

- X-account is gekoppeld via Socialit (`@nieuwsgier`). Scopes omvatten o.a. `tweet.read/write`, `users.read`, `dm.read/write`, `offline.access`, `bookmark.read/write`, `like.read/write` (likes/unlikes zijn via X self-serve/Enterprise alsnog niet uitvoerbaar; `x/search` vereist Socialit Pro; For You bestaat niet). **`media.write` ontbreekt** op de huidige koppeling; daardoor geeft DM-bijlage-upload een `missing_scopes`-fout met reconnect-link. Opnieuw verbinden via `/api/x/connect` kan de scope toevoegen.
- Kosten: `post_read` $0,005 per gelezen post, `user_read` $0,01, `dm_read` $0,01. Timelines halen 10 posts per fetch, replies-feed 10, DM-lijst 5 gesprekken. Handmatig verversen is gedempt (12 s). Geen betaalde quote-lookups; quotes/RT's/video's via gratis `cdn.syndication.twimg.com`. De 15-min achtergrondtaak in de Mac-app draait bewust zolang de app open is; app afsluiten stopt de kosten.
- Cachekeys in `dw_user_state`: `x-timeline-v3:<user>`, `x-replies-feed-v1:<user>`, `x-dm-v1:<user>`, `x-dm-item-v1:<user>:<gesprekId>`, `x-replies-v2:<user>:<tweetId>` (30 min TTL), `x-bookmarks:<user>`, `youtube-kijkgedrag:<user>`, `media-gekeken:<user>`, e.a.

- **Sync-fase bleef hangen**: `dw_gmail_imports.phase` stond op `triaging` terwijl er 0 ongetrieerde berichten waren. Daardoor bleef `TodayView` `/api/gmail/import` herhaaldelijk aanroepen, bleef de melding “De laatste mailgegevens zijn mogelijk verouderd.” zichtbaar en kon Gmail-rate-limiting het ophalen van bijlagen laten mislukken. Fix in `lib/gmail/sync.ts` (triage-fase krijgt altijd een ronde en wordt dan `done`), `TodayView.tsx` (triage zonder `pending` telt niet als syncing en stopt de poll-loop) en `AppShell.tsx` (indicator alleen bij echte pending-triage). De frontend-fix werkt na een nieuwe app-build; de backend-fix vereist een deploy.
- **Gmail-reconnect niet opgeslagen**: in Supabase stond `dw_gmail_connections.connected_at`/`updated_at` na Daniels reconnect nog op 17 december 15:15 UTC. Als de bijlagefout na de nieuwe build blijft, opnieuw koppelen en controleren of de rij in Supabase bijwerkt (of de melding na de OAuth-redirect melden).

## Nog niet bevestigd / open punten

- **Uncommitted werk**: antwoord/concept-layout, compose/doorsturen, paperclip-knoppen, incasso-preview, juiste actievolgorde onder facturen, optimistisch versturen vanuit OpenUI-preview, €-tab-teller met declaratietotaal, tabblad Overig hernoemd naar Backlog, YouTube-fallback, Sonos-mute en bestellingen zijn nog niet gepusht. De Mac-build van 20:44 bevat deze wijzigingen inclusief het optimistisch versturen, de €-tab-teller (met tabkleur en 3px tussenruimte), de subtabs onder de €-tab (Zorg rechts uitgelijnd), de starttab Nieuws, de animatie bij het verschijnen van de Thuis-tab en de hernoeming naar Backlog; Vercel draait nog oudere code; de sync-fix in `lib/gmail/sync.ts` moet daarvoor ook gedeployed worden.
- **DM-verzenden is niet live getest** (geen echte DM verstuurd). De request/response-vorm is tegen de OpenAPI-schema's en met mocks getest; `x/dm-events` POST is de verzendroute.
- **DM-bijlagen** (image/GIF/video) zijn niet live getest en vereisen eerst `media.write` op de X-koppeling; de `media`-waarde wordt als data-URL naar `/x/dm-events` gestuurd; het exacte verwachte formaat van Socialit is niet bevestigd.
- **X-video pop-out** in de Mac-app is gebouwd (`115a5c3`), maar niet in de draaiende Mac-app bevestigd; de popout-pagina, CSP en Rust-compilatie zijn gecontroleerd. Browser-PiP-pad is niet in Safari getest.
- **YouTube-popout** is in eerdere rondes in headless Chrome en de Mac-app getest; de laatste media-knop/CC-wijzigingen zijn niet integraal opnieuw in de Mac-app bevestigd. YouTube `eval`-bridge werkt via dezelfde routes als de eerdere progressiestatus; als iets niet reageert, controleer `/native/youtube-spelerstatus`, `/native/youtube-voortgang` en de popout-origin (`localhost`).
- **Antwoord/concept en compose/doorsturen**: layout en AI-gedrag zijn in de dev-server getest; nog niet in de Mac-app/productie na build bevestigd. `NewMailSheet` heeft twee paden: ingebed in OpenUI (`gskin2-openui-compose`, vaste layout, portal-footer) en de Modal-fallback (`inhoudVast` in `components/kit/modal.tsx`).
- **Focus YouTube**: typecheck en lokale functietests zijn groen; de live Focus-lijst in de dev-preview kon niet opnieuw worden getest omdat YouTube daar om opnieuw koppelen vroeg (`Koppel YouTube opnieuw via Account.`).
- `npm run agent:verify` faalt op een bestaande, ongerelateerde fixture (`verify-agent.mjs` verwacht `premie` in de dagbriefing); niet veroorzaakt door de X-wijzigingen.
- `npx tsc --noEmit` is groen op de huidige working tree. `npm run x:verify` en `cargo check --manifest-path src-tauri/Cargo.toml --target aarch64-apple-darwin` zijn niet opnieuw na de laatste uncommitted wijzigingen gedraaid.
- Laatste push (`02be56c`) is niet gecontroleerd op Vercel-deploy; backendroutes werken pas na deploy. De Mac-app gebruikt de backend via proxy.

## Belangrijkste bestanden

| Onderdeel | Bestanden |
| --- | --- |
| X-client/API | `lib/x/socialit.ts`, `lib/x/types.ts`, `lib/x/tekst.ts`, `lib/x/store.ts`, `lib/x/schema.ts`, `lib/x/tweet-result.ts`, `lib/x/client.ts`, `lib/x/conversatie.ts` |
| X-routes | `app/api/x/accounts/route.ts`, `app/api/x/timeline/route.ts`, `app/api/x/replies/route.ts`, `app/api/x/dm/route.ts`, `app/api/x/dm/[id]/route.ts`, `app/api/x/dm/[id]/messages/route.ts`, `app/api/x/tweets/[id]/route.ts`, `app/api/x/tweets/[id]/replies/route.ts`, `app/api/x/tweets/[id]/reply/route.ts`, `app/api/x/tweets/[id]/actie/route.ts`, `app/api/x/bookmarks/route.ts`, `app/api/x/connect/route.ts`, `app/api/x/callback/route.ts` |
| X-UI | `components/XTimeline.tsx`, `components/XDM.tsx`, `components/XVideo.tsx`, `components/XTweet.tsx`, `components/XTweetPreview.tsx`, `components/XAfbeeldingPreview.tsx`, `components/XLogo.tsx`, `components/XAccounts.tsx`, `components/useXBookmarks.ts` |
| X-video/popout | `app/api/x/video-popout/route.ts`, `lib/x-video-status.ts`, `components/XVideo.tsx`, `src-tauri/src/main.rs` (`x_video_popout`, `x-video-popout`, `x-video-status`, `x-video-bediening`) |
| Schrijfregel | `lib/schrijfregel.ts` (`netteTitel`, `netteTweet`) |
| YouTube | `components/YouTube.tsx`, `app/api/youtube/player/route.ts`, `components/MediaLijst.tsx`, `lib/youtube.ts`, `lib/youtube-leren.ts`, `app/api/youtube/route.ts`, `app/api/youtube/kijkgedrag/route.ts`, `lib/video-status.ts` |
| Mac/Tauri | `src-tauri/src/main.rs` (lokale proxy, popouts, 15-min taak, native routes), `src-tauri/src/vensterknoppen.m` (vensterknoppen + `gskin_vergrendel_verhouding`), `src-tauri/src/beeld_in_beeld.m`, `src-tauri/build.rs`, `desktop/main.tsx` (zet `data-gskin-desktop`) |
| Gskin-context/Postvak | `components/GskinVooruitzicht.tsx` (contexttabs, subtabs, dots, popout-status/toggle, DM-provider, Bewaard), `components/NieuwsKop.tsx`, `components/AppProvider.tsx`, `components/TodayView.tsx`, `components/MediaLijst.tsx`, `components/InboxGrid.tsx` |
| OpenUI/documentvel | `components/GskinDocumentvel.tsx` (buitenklik sluit preview), `components/AtelierList.tsx` (ConceptVak, postvak, acties), `components/AtelierContent.tsx` (`MailVoet`), `components/AtelierDetail.tsx`, `components/NewMailSheet.tsx` (compose/doorsturen), `components/kit/modal.tsx` (`inhoudVast`), `app/api/inbox/preview/route.ts`, `lib/gmail/store.ts` (`storedMessageForward`), `lib/gmail/fetch.ts` (`doorstuurBron`) |
| Sonos | `lib/sonos.ts`, `components/Sonos.tsx`, `app/api/sonos/route.ts` |
| Incasso/bestellingen | `lib/agent/incasso.ts`, `lib/agent/payment.ts`, `lib/agent/classify.ts`, `lib/agent/build.ts`, `lib/agent/types.ts`, `components/ShipmentsPanel.tsx` |
| Overig | `app/globals.css` (o.a. `.gskin-x-*`, `.gskin2-speler-*`, `.gskin2-compose-*`, `.gskin2-openui-compose`, `.atelier-concept-*`, popouts), `scripts/verify-x.mjs`, `lib/werkafspraken-standaard.ts` |

## Verificatie

```sh
cd "/Users/Daniel/Created Apps/DW Gskin"
npx tsc --noEmit
npm run x:verify
cargo check --manifest-path src-tauri/Cargo.toml --target aarch64-apple-darwin
git diff --check
npm run desktop:build   # alleen op expliciet verzoek van Daniel
```

- `npm run agent:verify` heeft een bekende, ongerelateerde `premie`-assertie.
- Geen audio in headless tests.
- Voor live X-tests: gebruik de bestaande Socialit-credits spaarzaam en test geen echte DM-verzending zonder opdracht.
- Headless Chrome-tests voor antwoord/concept, compose/doorsturen en Postvak gebruikten een eigen `--user-data-dir` en `--mute-audio`; controleer visuele details altijd in de dev-server of na expliciete build in de Mac-app.

## Hue Living Street (20 december 2026)

- Instellingen → Hue → Custom lights: standaardmodus toont de volledige originele lichtmaskers; custommodus heeft een klikbare nachtillustratie met ramen, deuren en buitenlampen. Elke klik wijzigt de lokale instellingen meteen. Het eerder opgegeven patroon is de initiële customselectie; de twee rechter technische maskers vormen woning 4. De daadwerkelijke Hue-lampen worden door dit scherm niet geschakeld.

- Permanente uitschakeling van afzonderlijke lichtpunten: huis 1 eerste etage; huis 2 boven; huis 3 boven en beide deurglazen plus lamp bij de voordeur; rechterwoning (technische maskers 4 en 5) boven alleen het meest rechtse raam. CSS-clip op de bestaande maskers in ThuisStraat, onafhankelijk van Hue-stand. TypeScript gecontroleerd, nog niet gebouwd.

- **Thuis** toont nu de nieuwe Hue Living Street (`components/ThuisStraat.tsx`) in het bestaande `.thuis-venster` (zelfde 485:209-container, radius, badge "Ik ben thuis", scènes, dimmer en Sonos-afstand). De oude SVG-scènes (`ThuisScene`/`ThuisSceneDag`) worden niet meer gerenderd op Thuis.
- **Assets** in `public/hue/`: uit `Gskin-Hue-assets.zip` (1774×887) opgeschoonde `street-day/base/night.png` (vaste zonnehalo rechtsboven verwijderd, ingebakken raamverlichting en buitenlichten verwijderd), plus `windows-house-1..5.png` (zachte glasmaskers per woning), `exterior-house-1..5.png` (zachte lichtkringen per woning voor tuin-/deurverlichting), `sun.png`, `moon.png`. De originele bronbestanden en het zip-bestand zijn niet aangepast. De straatlagen worden gecentreerd in een exact 1774:887-vlak; de container snijdt boven/onder bij.
- **Astronomie** (`lib/hue/astronomie.ts`): lokale NOAA-berekening voor Alkmaar (52.6324, 4.7534, Europe/Amsterdam): zonshoogte/azimut, zonsopkomst/ondergang, burgerlijke schemering, dag/schemer/nacht-gewichten en maanhoogte/azimut/fase/verlichting. Geen externe API. Wordt één keer per minuut en bij terugkeer naar het tabblad bijgewerkt.
- **Hue-status**: `hue_lampen` in `src-tauri/src/main.rs` geeft naast `id/naam/niveau` nu ook `aan`, `bri`, `ct`, `hue`, `sat` en `kleurmodus` terug; bestaande PUT-logica en scènes `avond/lezen/film/uit` zijn ongewijzigd. `lib/hue/kleur.ts` zet CT (mired) of HS om naar RGB, middelt actieve lampen en gebruikt een natuurlijke helderheidscurve; een lokale scène/dimactie toont direct een optimistische stand tot de bridge terugmeldt.
- **Eigen woning**: instelling `hueEigenHuis` (0–5, standaard 0) in `Settings`/`lib/settings.ts`, te kiezen in **Instellingen → Thuis → Hue → Eigen woning op de Hue-straat**. `0` = niet gekozen: alle woningen volgen Hue (zoals de oude dimmer). `1–5`: alleen die woning volgt kleur en helderheid van Hue; overige woningen krijgen deterministisch, subtiel omgevingslicht (gedempt overdag, warmer 's avonds/nacht). Bij Hue uit is de eigen woning donker; zonder Hue-koppeling krijgen alle woningen omgevingslicht. De straat is niet aan een vaste woning van de gebruiker gekoppeld.
- **Verversen**: `useThuisVerbinding` houdt de 30s-verbindingscheck. Alleen zolang het Thuis-tabblad open is, pollt de Mac-app elke 6 seconden rechtstreeks `/native/hue/lampen` (extern via Hue-app/schakelaar binnen ~6s zichtbaar); daarbuiten niet. Na een scène/dimactie volgt direct een verversing via `gskin2:thuis-verbinding`. De webvariant gebruikt de bestaande backend en cache (extern tot ca. 25s).
- **Weer**: bestaande `WeatherNow.condition` uit `useApp()` wordt gemapt naar helder/half bewolkt/bewolkt/mist/regen/sneeuw/onweer; statische CSS-overlays (geen animatie, geen extra API). Bij nacht en helder weer verschijnen statische sterren. Bewolking/mist/regen dempen zon en maan.
- **Maan en zon**: sprites zweven in de zichtbare skyline met CSS-transities; maan heeft een dynamisch fasemasker (schaduwcirkel binnen de maanschijf, wassend/afnemend). `prefers-reduced-motion` schakelt de transities uit. Geen requestAnimationFrame, Canvas, WebGL of continu-animaties.
- **Debugmodus** (verborgen): `?hueDebug=1` aan, `?hueDebug=0` uit; wordt onthouden in `localStorage` onder `gskin:hue-debug` en geldt alleen lokaal (de Mac-app heeft eigen opslag). Toont een compact paneel onder het venster met tijd/datum en presets (zonsopkomst, middag, blauwe uur, zonsondergang, middernacht), handmatige zon- en maanstanden/fase, Hue-simulatie (helderheid, CT/HS, scènepresets), eigen woning, weer en een uitleesregel. In debugmodus is het Thuis-tabblad ook zonder Hue/Sonos beschikbaar in de webpreview (`GskinVooruitzicht.tsx`).
- **Bestanden**: `components/ThuisStraat.tsx`, `components/ThuisStraatDebug.tsx`, `components/ThuisPaneel.tsx`, `lib/hue/astronomie.ts`, `lib/hue/kleur.ts`, `lib/hue/weer.ts`, `lib/hue/debug.ts`, `lib/hue/street.ts`, `lib/hue.ts`, `lib/thuis-verbinding.ts`, `lib/types.ts`, `lib/settings.ts`, `components/InstellingenView.tsx`, `components/GskinVooruitzicht.tsx`, `src-tauri/src/main.rs`, `app/globals.css`, `public/hue/`.
- **Verificatie**: `npx tsc --noEmit` zonder fouten; `cargo test --manifest-path src-tauri/Cargo.toml hue_tests` geslaagd; `npm run desktop:build` geslaagd en `/Applications/Gskin.app` (24,25 MiB, ad-hoc getekend) geïnstalleerd en opnieuw gestart (nieuwe pid). In de webpreview visueel gecontroleerd: nacht, zonsondergang, middag, eigen woning (film/woning 3) met omgevingslicht overige woningen, regenoverlay, maanfase en debugpaneel. **Niet bevestigd**: live koppeling met de echte Hue Bridge (geen bridge/sleutel in deze sessie) en de daadwerkelijke Mac-vensterweergave (geen schermcapture-toegang in de sessie); de webpreview gebruikt voor de desktopweergave een tijdelijke testroute die daarna is verwijderd. GPU-belasting is niet apart met `ioreg` gemeten.

- **Plusknop "Nog te doen." (20 dec 2026)**: de slagschaduw werd afgesneden door de sticky kop (`.kleef-schaduw::after` lag boven de knop) en door de horizontale overflow-clip van `.atelier-rail-scroll` op de rechterkolomgrens. In `app/globals.css` staat de `.atelier-round` in `.atelier-todo-kop` nu op `z-index:2` en krijgt `.atelier-rail-scroll` 24px extra scrollruimte rechts (`margin-right:-24px; padding-right:24px`) binnen de bestaande paginamarge. Licht/donker gecontroleerd in de webpreview op 1365px.
- **Build 20 dec 23:30**: `npm run desktop:build` geslaagd; `/Applications/Gskin.app` (24,25 MiB) opnieuw geïnstalleerd en gestart (bevat de Hue Living Street en de plusknop-schaduwfix).
- **Mac-app toonde oude versie na build (20 dec 23:44)**: de ingebouwde loopback-server (`asset()` in `src-tauri/src/main.rs`) stuurde geen `Cache-Control` mee en redirectde `/start/{nonce}` altijd naar dezelfde `/`-URL. WKWebView kon daardoor de oude `index.html` uit cache laden. Nu krijgt elke embedded asset `Cache-Control: no-store` en redirect `/start/{nonce}` naar `/?_gs={nonce}` (unieke cache-key per start). Opnieuw gebouwd, geïnstalleerd en gestart (pid 58288).
