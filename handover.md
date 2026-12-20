# Overdracht Gskin

19 december 2026 · werkmap `/Users/Daniel/Created Apps/DW Gskin`

## Status nu

- Laatste push: `02be56c` (taakverversing/Sonos-opslag). Daarnaast staan er nog uncommitted wijzigingen in de working tree, o.a. voor antwoord/concept, compose/doorsturen, paperclip-knoppen, incasso-preview en actievolgorde onder facturen.
- Nieuwste Mac-build: geïnstalleerd in `/Applications/Gskin.app` (18,68 MiB, 19 dec 20:55); bevat de juiste actievolgorde, de Betaald-uitsluiting bij incasso's, optimistisch versturen vanuit de OpenUI-preview, de €-tab-teller (met tabkleur, 3px tussenruimte en 2px linkermargecorrectie), de subtabs onder de €-tab met `Zorg` rechts uitgelijnd, de starttab Nieuws met geanimeerde Thuis-tab, het hernoemen van tabblad Overig naar Backlog, de sync-fix voor de blijvende triage-fase/poll-loop en het prullenbak-icoon voor Verwijderen, plus de overige uncommitted wijzigingen. Nog niet gepusht. De dunnere “Nu”-cirkel op post-its (stroke-width 1.5) staat in de working tree en is nog niet gebouwd.
- Dev-server draait momenteel niet (laatste controle: geen `next dev`-proces, poort 3000 vrij). Niet onnodig herstarten; stoppen/starten alleen op verzoek van Daniel.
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
- De €-tab toont achter het euro-icoon het totaalbedrag van alle openstaande declaraties (`declareItems`, bonnetjes + zorgfacturen), per valuta; EUR zonder extra euroteken. De teller erft de tabkleur: gedempt als de tab niet geselecteerd is, accentkleur als hij actief is. De tussenruimte tussen euro-icoon en bedrag is 3px. De €-tab heeft 2px negatieve linkermarge zodat de optische ruimte tussen het Bewaren-icoon en het €-teken gelijk is aan die tussen Backlog en het Bewaren-icoon. Zonder bekend bedrag is de teller verborgen.
- De subtabs `Declaraties` en `Zorg` staan onder de actieve €-tab; de actieve tab wordt via `aria-pressed` gevonden (niet meer via de exacte aria-label, die nu het bedrag bevat). Bij Declareren is de subtabrij rechts uitgelijnd tegen de rechterkantlijn van de kolom, zodat `Zorg` op die lijn eindigt.
- Contextkolom start standaard op `Nieuws` zolang de thuisverbinding (Hue/Sonos) nog wordt gezocht; de Thuis-tab is dan nog niet zichtbaar. Zodra Hue of Sonos later beschikbaar komt, verschijnt de Thuis-tab met een animatie en schuiven de tabs rechts ervan naar rechts; de geselecteerde tab blijft geselecteerd. De subtabrij volgt de verplaatste tab via offset-metingen.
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
- **Media-icoon naast Nieuws** verschijnt zolang een X-video actief is (ook in popout) en togglet play/pause met dezelfde iconen/werking als de Media-knop naast Media. Status in `lib/x-video-status.ts`.
- **YouTube-popout** draait bewust op `http://localhost:<port>`, niet op `127.0.0.1`: YouTube's JS API/embed weigert een IP-origin. De hoofdapp blijft op `127.0.0.1` (localStorage blijft behouden). Popout: randloos/transparant/16:9, eigen controls, CC-knop links naast volume (standaard uit, via `loadModule/unloadModule('captions')`), controls verbergen na ~2,8 s en direct bij muis verlaten, terug bij muisbeweging; pauzeren houdt ze zichtbaar. Voortgang en speelstatus gaan via `/native/youtube-voortgang` en `/native/youtube-spelerstatus` naar de hoofdapp; de Media-knop naast Media bedient de popout via `/native/youtube-popout/bediening`.
- **YouTube-lijst**: de standaardlijst gebruikt eerst opgeslagen abonnementen (24u cache in `dw_user_state`, key `youtube-abonnementen:<user>`), daarna RSS-feeds en fallback-kopieën; bij API-fout vallen video's terug op RSS-metadata (`lib/youtube.ts`) en de laatst geladen lijst (`youtube-standaard:<user>`). De client stuurt kanaal-ID's uit de bestaande lijst mee als `kanalen`-fallback. Werkt daardoor ook zonder leesbaar/werkend token; bij een onleesbaar token volgt “Koppel YouTube opnieuw via Account.”.
- **YouTube-markering**: de laatst bekeken video heeft altijd een rood play-pijltje (ook na volledig bekijken). `MediaLijst` zet direct een lokaal voorlopig kijkmoment zodra een nieuwe video actief wordt (`spelendId`), zodat na auto-next de rode markering meteen naar de nieuwe video springt.
- **Focus-personalisering**: `lib/youtube-leren.ts` weegt afkijken zwaarder (1.45 vs max 0.75), bewaart recente interesses 7 dagen voor de rangschikking (12 uur zichtbaarheid ongewijzigd), genereert tot 5 gerichte zoekopdrachten (likes, recente titels, kanalen, onderwerpen) en haalt via RSS ook recente uploads op van gewaardeerde/gekeken kanalen. `lib/youtube-aanbevelingen.ts` cachet per query 6 uur (max 30 queries) en wisselt resultaten af. Likes/dislikes werken sterker door (gedislikete video's worden uit Focus gefilterd; een like ververst de Focus-lijst). `recenteFocus` houdt de persoonlijke volgorde vast in plaats van opnieuw op datum te sorteren.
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
