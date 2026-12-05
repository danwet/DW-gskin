# Terugpunt: stabiele versie vóór het nieuwe desktop-ontwerp

Dit is de versie waar je altijd naar terug kunt als het nieuwe desktop-ontwerp
(met OpenUI) niet bevalt.

- **Datum vastgelegd:** 5 december 2026
- **Git-tag:** `terugpunt-pre-openui-desktop`
- **Bevat:** de huidige werkende app — Focus-tabs, notificatiecentrum,
  ingescande facturen met QR/betaalvelden, concepten, apartgezet, afgehandeld.
  Zonder het nieuwe desktop-ontwerp en zonder OpenUI.

## Terugzetten

```bash
# Alleen bekijken (je huidige werk blijft staan)
git checkout terugpunt-pre-openui-desktop

# Of de huidige branch hard terugzetten
# (let op: gooit niet-gecommitte wijzigingen weg)
git reset --hard terugpunt-pre-openui-desktop

# Terug naar main en verder werken
git checkout main
```

De tag staat lokaal. Naar de remote sturen kan met:

```bash
git push origin terugpunt-pre-openui-desktop
```
