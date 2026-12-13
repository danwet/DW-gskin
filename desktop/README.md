# Gskin voor macOS

## Lokaal bouwen

Op een Apple Silicon Mac met macOS 14 of nieuwer, Node.js, de Xcode Command Line Tools en Rust:

```sh
npm ci
npm run desktop:build
```

Het buildcommando installeert de gecontroleerde bundel in `/Applications/Gskin.app`. Open die app vanuit Finder of voeg hem toe aan het Dock. Sluit een nog draaiende versie af met ⌘Q voordat je de nieuwe versie opent. Deze build gebruikt een lokale ad-hoc-handtekening. Distributie naar andere Macs vraagt een aparte Developer ID-release.

## Wat wordt waar uitgevoerd?

| Onderdeel | Web | Mac |
|---|---|---|
| Focus, Vooruitblik, Klaargezet, Nieuws, Overig, tijdlijn, OpenUI | De gedeelde React-componenten en `app/globals.css` draaien in Next.js. | Vite bundelt dezelfde componenten, stijlen, iconen en lettertypen. De .app laadt ze via de ingebouwde Tauri-server op 127.0.0.1. |
| Navigatie | Next.js verzorgt routes en paginalinks. | `desktop/navigatie.ts` en `desktop/Link.tsx` koppelen de gedeelde interface aan lokale vensterroutes. |
| Account, mail, agenda, synchronisatie | De Next.js-routes in `app/api` draaien op de Gskin-backend. OAuth, Google-tokens, triage en Supabase blijven daar. | Tauri geeft de bestaande API-aanvragen door aan die backend. De Mac-sessie staat in Sleutelhanger. Rechtstreekse Supabase Realtime is uitgeschakeld in de Mac-bundel. |
| Lokale AI | De bestaande lokale engine- en terugvalroutes blijven beschikbaar. | Dezelfde prompt, modelinvoer en validatie. De koppeling in Tauri geeft alleen Ollama `/api/show` en `/api/chat` voor `qwen2.5:3b` door aan het lokale proces. |

De systeembrowser opent de bestaande Google-login. De Gskin-backend controleert het account en geeft een kort geldig overdrachtsticket uit. De Mac wisselt dat ticket in met een unieke sleutel en verifieert de ontvangen sessie bij dezelfde backend voordat die in Sleutelhanger komt. De routes `/desktop/aanmelden` en `/api/desktop/session` moeten op de gekozen backend uitgerold zijn. Er is geen extra Google-callback op Vercel nodig.

Bij serveruitval toont het venster welke gegevens niet bereikbaar zijn. Een bestaande sessie laat het dashboard openen met de gegevens die de interface nog in het geheugen of de browseropslag heeft. Er is geen aparte offline maildatabase of wachtrij voor wijzigingen.

Voor een lokale aanmeldproef met de geregistreerde Google-callback voor localhost:

```sh
GSKIN_BACKEND_URL=http://localhost:3000 npm run desktop:build
```

De normale build gebruikt `https://dw-gskin.vercel.app`. Gebruik de lokale backend alleen voor ontwikkeling. De app bevat geen .env-bestanden of servergeheimen.

## Updates

Commit en push één keer vanuit dezelfde repository. Vercel bouwt de webapp op de gebruikelijke manier. Bouw en vervang daarnaast de geïnstalleerde .app wanneer gedeelde UI, desktopcode of gebundelde bestanden zijn veranderd. Puur serverwerk wordt zichtbaar zodra Vercel de API-wijziging heeft uitgerold. De lokale Mac-build heeft geen ingebouwde updater.
