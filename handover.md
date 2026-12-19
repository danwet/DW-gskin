# Overdracht Gskin

19 december 2026 · werkmap `/Users/Daniel/Created Apps/DW Gskin`

## Postvak op desktop

- De wijzigingen op basis van `Gskin-Postvak-v2.html` staan in `components/GskinVooruitzicht.tsx`, `NieuwsKop.tsx`, `GskinDocumentvel.tsx` en `app/globals.css`. De laatste instructies hieronder gaan voor op de HTML.
- Persoonlijk groepeert op verzenddag met ontvangstdatum als terugval. Overig behoudt de bestaande classificatie. Bewaard zoekt door alle ingeladen jaren van mail, media en X en herstelt de uitklapstand bij wissen.
- Vlakke rijen zonder hovereffect of chevron. Selectie heeft links 12 px binnenmarge. Het bestaande documentvel ligt boven de post-its, zonder sluitkruisje. Escape en opnieuw klikken op de rij sluiten het vel.
- Onder € blijft Zorg binnen de kolom bij verkleinen. Alleen het actieve totaal staat rechts naast Totaal, met erboven de telling in afzenderstijl. Alleen openstaande declaraties tellen mee, apart per valuta. Bonnetjes zijn uitgaven, de overige items zorgfacturen.
- Groepeer op handledAt, daarna payment.paidAt, paidAt of bondatum. Dit is een weergaveregel en verandert geen betaalstatus.
- Geïsoleerde Chrome-test met fictieve data voor archiefzoeken, focusherstel, openen en sluiten, gesimuleerde hover en de oorspronkelijke subtotalen. Na de laatste wijzigingen nog met echte gegevens controleren, vooral € bij smalle vensters en de telling per subtab. De definitieve versie heeft geen sluitkruisje meer.
- Mac bouwen en installeren met `npm run desktop:build`. Na installatie eventueel de draaiende app herstarten via `/Applications/Gskin.app`.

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
- Daniel werd eerder geïrriteerd door standaard Vercel-deploy-opmerkingen en automatische handover-updates. Alleen handover bijwerken als hij erom vraagt.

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
- **DM**: lijst toont gebruikers/gesprekspartners (avatar, naam, @username, tijd) met rode stip bij ongelezen; klik opent het gesprek in de OpenUI-preview. Onderaan de preview staat een composer: Enter verstuurt, Shift+Enter nieuwe regel, max. 10.000 tekens, één bijlage (afbeelding/GIF/video; afbeeldingen worden client-side verkleind; limiet ±2,5 MB). Verzenden gaat via `POST /api/x/dm/[id]/messages` → Socialit `/x/dm-events` met idempotency key; daarna worden de DM-caches bijgewerkt. Openen markeert het gesprek lokaal als gelezen (`gelezenOp` in de provider).
- **Sonos**: robuustere client (User-Agent, retries op 429/5xx, lege POST-body, foutlogging). Sonos-tokens/group in Supabase; lokale env heeft geen Sonos-secrets.
- **Incasso/facturen**: classifier houdt facturen/maandfacturen als factuur (`action_needed`), ook bij "wordt automatisch geïncasseerd"; alleen zuivere incasso-opdrachten/meldingen zijn incasso. Bestaande Shave-factuurkaart wordt bij laden hersteld.
- **Mail/Nieuws**: RSS is volledig verwijderd; Nieuws gebruikt persoonlijke nieuwsbrieven/info-mails en X. `netteTitel` wordt gebruikt voor mail-/artikeltitels en video's.

## X/Socialit-koppeling en kosten

- X-account is gekoppeld via Socialit (`@nieuwsgier`). Scopes omvatten o.a. `tweet.read/write`, `users.read`, `dm.read/write`, `offline.access`, `bookmark.read/write`, `like.read/write` (likes/unlikes zijn via X self-serve/Enterprise alsnog niet uitvoerbaar; `x/search` vereist Socialit Pro; For You bestaat niet). **`media.write` ontbreekt** op de huidige koppeling; daardoor geeft DM-bijlage-upload een `missing_scopes`-fout met reconnect-link. Opnieuw verbinden via `/api/x/connect` kan de scope toevoegen.
- Kosten: `post_read` $0,005 per gelezen post, `user_read` $0,01, `dm_read` $0,01. Timelines halen 10 posts per fetch, replies-feed 10, DM-lijst 5 gesprekken. Handmatig verversen is gedempt (12 s). Geen betaalde quote-lookups; quotes/RT's/video's via gratis `cdn.syndication.twimg.com`. De 15-min achtergrondtaak in de Mac-app draait bewust zolang de app open is; app afsluiten stopt de kosten.
- Cachekeys in `dw_user_state`: `x-timeline-v3:<user>`, `x-replies-feed-v1:<user>`, `x-dm-v1:<user>`, `x-dm-item-v1:<user>:<gesprekId>`, `x-replies-v2:<user>:<tweetId>` (30 min TTL), `x-bookmarks:<user>`, `youtube-kijkgedrag:<user>`, `media-gekeken:<user>`, e.a.

## Nog niet bevestigd / open punten

- **DM-verzenden is niet live getest** (geen echte DM verstuurd). De request/response-vorm is tegen de OpenAPI-schema's en met mocks getest; `x/dm-events` POST is de verzendroute.
- **DM-bijlagen** (image/GIF/video) zijn niet live getest en vereisen eerst `media.write` op de X-koppeling; de `media`-waarde wordt als data-URL naar `/x/dm-events` gestuurd; het exacte verwachte formaat van Socialit is niet bevestigd.
- **X-video pop-out** in de Mac-app is gebouwd (`115a5c3`), maar niet in de draaiende Mac-app bevestigd; de popout-pagina, CSP en Rust-compilatie zijn gecontroleerd. Browser-PiP-pad is niet in Safari getest.
- **YouTube-popout** is in eerdere rondes in headless Chrome en de Mac-app getest; de laatste media-knop/CC-wijzigingen zijn niet integraal opnieuw in de Mac-app bevestigd. YouTube `eval`-bridge werkt via dezelfde routes als de eerdere progressiestatus; als iets niet reageert, controleer `/native/youtube-spelerstatus`, `/native/youtube-voortgang` en de popout-origin (`localhost`).
- `npm run agent:verify` faalt op een bestaande, ongerelateerde fixture (`verify-agent.mjs` verwacht `premie` in de dagbriefing); niet veroorzaakt door de X-wijzigingen.
- `npx tsc --noEmit`, `npm run x:verify` en `cargo check --manifest-path src-tauri/Cargo.toml --target aarch64-apple-darwin` slagen op `115a5c3`.
- Laatste push (`115a5c3`) is niet gecontroleerd op Vercel-deploy; backendroutes werken pas na deploy. De Mac-app gebruikt de backend via proxy.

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
| Gskin-context | `components/GskinVooruitzicht.tsx` (contexttabs, subtabs, dots, popout-status/toggle, DM-provider), `components/AppProvider.tsx`, `components/TodayView.tsx`, `components/MediaLijst.tsx` |
| OpenUI/documentvel | `components/GskinDocumentvel.tsx` (escape/klik-in-preview uitzonderingen voor `[data-gskin-lokaal-popup]`) |
| Sonos | `lib/sonos.ts`, `components/Sonos.tsx`, `app/api/sonos/route.ts` |
| Incasso | `lib/agent/incasso.ts`, `lib/agent/classify.ts`, `lib/agent/build.ts`, `lib/agent/types.ts` |
| Overig | `app/globals.css` (o.a. `.gskin-x-*`, `.gskin2-speler-*`, popouts), `scripts/verify-x.mjs` |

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
