# Overscroll in een lijst (rubber-band, als een pagina in Safari)

Technische beschrijving van het scroll- en veergedrag van de focuslijst op
mobiel. Bedoeld om één op één over te nemen in een andere app.

Kort: de **lijst** is de scroller (niet de pagina), hij is zo hoog als zijn
inhoud met een **kleine speling** eronder, hij **veert zelf** en hij **ketent
niet** door naar de pagina. Daardoor blijft de kop staan en stuitert alleen de
lijst — ook als er maar twee berichten in staan.

> De veer zelf is alleen op iOS zichtbaar. Lokaal (desktop, Chrome) is het
> effect niet te controleren; daar zie je hooguit dat het vlak een paar pixels
> scrollbaar is.

---

## 1. Waarom de pagina niet mag scrollen

Op iOS veert bij het scrollen van de **pagina** de hele inhoud mee — inclusief
een sticky header, die daardoor zichtbaar omhoog/omlaag schuift. Wil je dat de
kop blijft staan én de lijst veert, dan moet de pagina stilstaan en moet de
lijst een eigen scrollvlak zijn.

| Scrollt de pagina? | Gevolg |
|---|---|
| ja | de kop veert mee; de lijst voelt "droog" of schuift onder de kop |
| nee, lijst scrolt zelf | kop staat vast, lijst veert (dit document) |

De pagina krijgt daarom géén scrollbereik op mobiel:

```css
main {
  overflow-y: auto;
  overscroll-behavior: none;   /* nooit doorgeven aan de body */
  -webkit-overflow-scrolling: touch;
}
```

De lijst is zo hoog dat de inhoud past (zie §3), dus de pagina heeft niets te
scrollen.

---

## 2. De eigenschappen die het gedrag bepalen

```css
.lijst {
  overflow-y: auto;
  overscroll-behavior-y: contain;   /* zelf stuiteren, niet doorschuiven */
  -webkit-overflow-scrolling: touch;/* momentum op oudere iOS */
  touch-action: pan-y;              /* verticaal scrollen mag, horizontaal niet */
}
```

| Eigenschap | Waarde | Wat het doet |
|---|---|---|
| `overflow-y` | `auto` | het vlak wordt een scrollcontainer, mét veer |
| `overscroll-behavior-y` | **`contain`** | de lijst veert zelf, maar de scroll lekt niet naar de pagina. `contain` houdt de veer lokaal; `none` haalt hem weg |
| `-webkit-overflow-scrolling` | `touch` | momentum op oudere iOS; moderne Safari doet dit zelf |
| `touch-action` | `pan-y` | verticale panning naar de browser, horizontaal naar de app (voor veeggebaartjes) |

De pagina heeft `overscroll-behavior: none`; zonder `contain` op de lijst zou
het scrollen daar naartoe ketenen en zou er bij de randen niets gebeuren.

---

## 3. De hoogte: gemeten, niet uitgerekend

De lijst begint onder een vaste kop met selector, en boven de vaste menubalk
onderaan. De beschikbare hoogte is:

```
beschikbaar = window.innerHeight − (afstand van scherm tot lijst)
              − (onderruimte: padding-bottom van de pagina + eigen marge)
```

De afstand tot de lijst is niet in CSS uit te rekenen (kop en selector hebben
variabele hoogtes), dus die wordt gemeten en als CSS-variabele bewaard:

```ts
const meet = () => {
  const el = lijstRef.current;
  if (!el) return;
  const top = Math.round(el.getBoundingClientRect().top);
  document.documentElement.style.setProperty("--lijst-top", `${top}px`);

  const main = document.querySelector("main");
  const onderruimte = (main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0) + 28;
  const beschikbaar = Math.max(120, Math.round(window.innerHeight - top - onderruimte));

  el.style.height = "";              // eerst meten met automatische hoogte
  const inhoud = el.scrollHeight;    // inhoud inclusief de speling uit §5
  el.style.height = `${Math.max(80, Math.min(beschikbaar, inhoud) - 2)}px`;
};
```

De meting hangt aan een `useEffect` met `[items.length, activeTab]` als
dependencies en loopt opnieuw bij `resize`: de lijst verschijnt soms pas na het
laden, en elke tab heeft een andere inhoudshoogte.

> Waarom niet `max-height` in CSS: met `max-height` is de doos bij een korte
> lijst precies zo hoog als de inhoud, en dan is er **nul** overloop — iOS veert
> dan niet. De hoogte moet dus 2 px krapper zijn dan de inhoud (zie §5).

---

## 4. `max-height` zou niet genoeg zijn

| | `max-height: 500px` | gemeten hoogte (dit document) |
|---|---|---|
| korte lijst | doos = inhoud → geen overloop → **geen veer** | doos = inhoud − 2 px → 2 px overloop → **wel veer** |
| lange lijst | scrollt | scrollt (gekapt op het beschikbare vlak) |

---

## 5. De 2 px speling

Een scrollcontainer zonder overloop veert op iOS niet: er is niets te
overscrollen. Daarom krijgt de lijst onderaan 2 px extra inhoud en is de doos
2 px krapper:

```html
<div class="lijst">                 <!-- hoogte via JS: min(beschikbaar, inhoud) − 2px -->
  <ul>…</ul>
  <span aria-hidden="true" class="block" style="height: 2px"></span>
</div>
```

Gevolg: `scrollHeight` is altijd 2 px groter dan `clientHeight`, dus de lijst is
scrollbaar en veert — terwijl er zichtbaar niets weg te scrollen is. Bij een
lange lijst komt daar de gewone overloop bij.

---

## 6. Wat je NIET moet doen

- **De sticky kop in dezelfde scroller laten zitten** als je wilt dat de lijst
  veert maar de kop blijft staan. De pagina moet stilstaan; de lijst scrollt.
- **`overscroll-behavior: none` op de lijst** zetten: dan is er geen veer meer.
- **`overscroll-behavior: none` op de pagina vergeten**: dan veert de body alsnog
  mee bij de randen.
- **`overflow: hidden` op de lijst**: geen scrollcontainer, dus geen veer.
- **`touch-action: none`** voor de veeggebaartjes: dan blokkeer je ook het
  verticaal scrollen. Gebruik `pan-y`.
- **Alleen `max-height`** gebruiken: dan veert een korte lijst niet (§4).

---

## 7. Browserdekking

| Browser | Gedrag |
|---|---|
| iOS Safari (16+) | veer en momentum zoals hierboven |
| iOS Safari (< 13) | heeft `-webkit-overflow-scrolling: touch` nodig |
| Chrome Android | geen rubber-band; wel momentum. `overscroll-behavior` voorkomt hier vooral het doorschieten |
| Desktop | geen veer; `overscroll-behavior: none` houdt de rand strak |

---

## 8. Minimale implementatie

```tsx
const lijstRef = useRef<HTMLDivElement | null>(null);

<div
  ref={lijstRef}
  className="lijst"
  style={{ touchAction: "pan-y", userSelect: "none" }}
>
  <ul>{items.map(…)}</ul>
  <span aria-hidden="true" style={{ display: "block", height: 2 }} />
</div>
```

```css
.lijst {
  overflow-y: auto;
  overscroll-behavior-y: contain;
  -webkit-overflow-scrolling: touch;
  /* hoogte komt uit JS: min(beschikbaar, inhoud) − 2px */
}
```

De `useEffect` uit §3 zet die hoogte; `28px` in de berekening is de ondermarge
van de pagina — vervang die door de marge in jouw app.
