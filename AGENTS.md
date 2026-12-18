# Werkafspraken

## Vragen beantwoorden en wijzigingen uitvoeren

- Beantwoord vragen eerst kort en direct. Bij een waaromvraag geef je de oorzaak. Zeg het als die nog onbekend is.
- Een observatie, foutmelding of vraag geeft op zichzelf geen opdracht om code, gegevens of instellingen te wijzigen. Wijzig alleen wat de gebruiker expliciet vraagt.
- Houd onderzoek en uitleg beperkt tot wat nodig is om de vraag te beantwoorden. Als een wijziging is gevraagd, houd die bij de afgesproken scope.

## Geen aannames over data

Een bewering over wat de app doet, wat er in de opslag staat of wat een scherm
toont, is pas iets waard als je het hebt gezien. Dus:

- **Opslag**: lees de echte rij voordat je iets over de inhoud zegt. Een lege
  string is niet hetzelfde als `null`, en een kolom die je verwacht kan leeg zijn.
- **API**: haal het endpoint op met een sessiecookie en lees het antwoord, in
  plaats van te redeneren wat het zou teruggeven.
- **Scherm**: meet in de browser (afmetingen, klassen, tekst) voordat je zegt dat
  iets verschoven, zichtbaar of weg is.
- **Gedrag**: als iets pas op de server werkt (Gmail-token, cron), zeg dat erbij
  en verzin geen resultaat dat je lokaal niet kunt bevestigen.

Bij twijfel: eerst kijken, dan pas beweren. En als iets niet getest is, dat
letterlijk zeggen in plaats van het als opgelost te brengen.

## Verder

- Niet pushen zonder dat de gebruiker "push" zegt.
- Niet na elke bewerking een build met commit draaien; de gebruiker bepaalt dat.
- De dev-server niet herstarten tenzij hij vastloopt.
- Bouw de Mac-app alleen als de gebruiker er expliciet om vraagt. Gebruik daarvoor `npm run desktop:build`, dat de app installeert in `/Applications/Gskin.app`. Gebruik die installatie voor Finder, Dock en oplevercontroles.

## KEIHARDE INSTRUCTIE — NOOIT OVERTREDEN

**ALTIJD LUISTEREN NAAR DE OPDRACHTGEVER. GEEN OPDRACHTEN NEGEREN.**

Een expliciete opdracht wordt letterlijk uitgevoerd. Niet herinterpreteren, niet
stilzwijgend iets anders doen, niet negeren. Bij onduidelijkheid: eerst vragen —
maar nooit een opdracht naast je neerleggen.

## Hergebruik, geen lappendeken

Als de opdrachtgever zegt: "neem X over van Y", "precies zoals bij Z" of "implementeer hetzelfde als W": kopieer de aanpak van dat werkende voorbeeld. Niet eromheen patchen, niet "bijna" gelijk maken en niet met eigen oplossingen komen. Eerst het voorbeeld bestuderen (DOM, CSS, component), dan dezelfde structuur toepassen. Als iets net anders uitpakt dan het voorbeeld, is het fout — ook al lijkt het te werken.

Dit is een harde eis: patchen en fixen kost de opdrachtgever enorm veel tijd. Hergebruik bestaande, werkende componenten en stijlen liever dan nieuwe varianten te maken.

## Wijzigingen in aanpak vastleggen

Als de gebruiker in de chat een aanpassing vraagt die de AI-aanpak of het dashboardgedrag bijstuurt (bijvoorbeeld weging, sortering, filters of weergaveregels), leg die wijziging altijd vast in **Instellingen → Agents → Persoonlijke voorkeuren**: werk `STANDAARD_WERKAFSPRAKEN` in `lib/werkafspraken-standaard.ts` bij. Als de gebruiker eigen aangepaste werkafspraken heeft opgeslagen, werk dan ook die opgeslagen tekst bij zonder andere secties te overschrijven.
