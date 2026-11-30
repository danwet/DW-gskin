# Overscroll in een lijst (rubber-band, als een pagina in Safari)

Technische beschrijving van het scroll- en veergedrag van de focuslijst op
mobiel. Bedoeld om één op één over te nemen in een andere app.

Kort: de **lijst** is de scroller (niet de pagina), hij heeft een
**maximumhoogte**, hij **veert zelf** en hij **ketent niet** door naar de pagina.
Daardoor blijft de kop staan en stuitert alleen de lijst.

---

## 1. Waarom de pagina niet mag scrollen

Op iOS veert bij het scrollen van de **pagina** de hele inhoud mee — inclusief
een sticky header, die daardoor zichtbaar omhoog/omlaag schuift. Wil je dat de
kop blijft staan én de lijst veert, dan moet de pagina stilstaan en moet de
lijst een eigen scrollvlak zijn.

Vuistregel:

| Scrollt de pagina? | Gevolg |
|---|---|
| ja | de kop veert mee; de lijst voelt "droog" of schuift onder de kop |
| nee, lijst scrolt zelf | kop staat vast, lijst veert (dit document) |

De pagina krijgt daarom op mobiel géén scrollbereik:

```css
.scroll-container {          /* de <main> van de app */
  overflow-y: auto;
  overscroll-behavior: none; /* geen doorvering naar de body */
}
```

De lijst is zo hoog dat de inhoud precies past (zie §3), dus de pagina heeft
niets te scrollen. Op desktop blijft het gewone paginascrollen staan.

---

## 2. De vier CSS-eigenschappen die het gedrag bepalen

```css
.lijst {
  overflow-y: auto;
  max-height: calc(100dvh - var(--lijst-top) - var(--onderruimte));
  overscroll-behavior-y: contain;   /* zelf stuiteren, niet doorschuiven */
  -webkit-overflow-scrolling: touch;/* momentum (oudere iOS) */
  touch-action: pan-y;              /* verticaal scrollen mag, horizontaal niet */
  overscroll-behavior-x: auto;
}
```

| Eigenschap | Waarde | Wat het doet |
|---|---|---|
| `overflow-y` | `auto` | het vlak wordt een scrollcontainer, mét scrollbar/veer |
| `max-height` | `calc(...)` | hij groeit mee met de inhoud tot het scherm vol is; **niet** `height` (zie §4) |
| `overscroll-behavior-y` | **`contain`** | de lijst veert zelf, maar de scroll "lekt" niet naar de pagina. `none` zou de veer op de pagina zetten of helemaal weghalen |
| `-webkit-overflow-scrolling` | `touch` | momentum op oudere iOS-versies; moderne Safari doet dit zelf |
| `touch-action` | `pan-y` | verticale panning naar de browser, horizontaal naar de app (voor veeggebaartjes) |

> `overscroll-behavior: contain` is de belangrijkste regel. Zonder die regel
> ketent het scrollen door naar de pagina, en de pagina heeft
> `overscroll-behavior: none` → dan gebeurt er bij het begin/einde **niets**.

---

## 3. De hoogte: `max-height` met een gemeten bovenkant

De lijst begint onder een vaste kop met selector. De beschikbare hoogte is:

```
max-height = 100dvh − (afstand van bovenkant scherm tot lijst)
             − (ruimte voor de vaste menubalk onderaan)
             − env(safe-area-inset-bottom)
             − (ondermarge van de pagina)
```

De afstand tot de lijst is niet in CSS uit te rekenen (kop + selector hebben
variabele hoogtes), dus die wordt één keer gemeten en in een CSS-variabele gezet:

```ts
useEffect(() => {
  if (!window.matchMedia("(max-width: 767px)").matches) return;
  const meet = () => {
    const el = lijstRef.current;
    if (!el) return;
    document.documentElement.style.setProperty(
      "--lijst-top",
      `${Math.round(el.getBoundingClientRect().top)}px`,
    );
  };
  meet();
  window.addEventListener("resize", meet);
  return () => {
    window.removeEventListener("resize", meet);
    document.documentElement.style.removeProperty("--lijst-top");
  };
}, [items.length]);          // ook opnieuw meten als de lijst verschijnt
```

Let op: de meting moet opnieuw gebeuren als de lijst pas later in de DOM komt
(bijvoorbeeld na het laden van data) — vandaar `items.length` als dependency.

---

## 4. `max-height`, geen `height`

| | `height: 500px` | `max-height: 500px` |
|---|---|---|
| korte lijst (2 items) | vlak blijft 500 px hoog, met lege ruimte; **kan onder de kop geschoven worden** | vlak is zo hoog als de inhoud; niets te scrollen |
| lange lijst | scrollt | scrollt |

Daarom `max-height`. De lijst is dan precies zo hoog als nodig, en zodra de
inhoud niet past wordt hij scrollbaar en veert hij.

---

## 5. Korte lijsten laten stuiteren: 1 px speling

Een scrollcontainer zonder overloop veert op iOS niet (er is niets te
overscrollen). Voor een lijst die wél in het scherm past, voeg je één pixel
extra inhoud toe:

```html
<div class="lijst">          <!-- overflow-y: auto; max-height: ... -->
  <ul>…</ul>
  <span aria-hidden="true" class="block h-px"></span>
</div>
```

Daarmee is `scrollHeight` één pixel groter dan `clientHeight`: de lijst is
scrollbaar (de veer werkt) terwijl er zichtbaar niets te scrollen valt.

---

## 6. Wat je NIET moet doen

- **De sticky kop in dezelfde scroller laten zitten** als je wilt dat de lijst
  veert maar de kop blijft staan. De pagina moet stilstaan; de lijst scrollt.
- **`overscroll-behavior: none` op de lijst** zetten: dan is er geen veer meer.
- **`overscroll-behavior: none` op de pagina vergeten**: dan veert de body alsnog
  mee bij de randen (hetzelfde effect als een scrollende pagina).
- **`overflow: hidden` op de lijst** zetten: dan is er geen scrollcontainer en
  dus geen veer.
- **`touch-action: none`** gebruiken voor de veeggebaartjes: dan blokkeer je ook
  het verticaal scrollen. Gebruik `pan-y`.

---

## 7. Browserdekking

| Browser | Gedrag |
|---|---|
| iOS Safari (16+) | veer en momentum zoals hierboven beschreven |
| iOS Safari (< 13) | heeft `-webkit-overflow-scrolling: touch` nodig |
| Chrome Android | geen rubber-band; wel momentum. `overscroll-behavior` voorkomt hier vooral het doorschieten naar de pagina |
| Desktop | geen veer; `overscroll-behavior: none` houdt de rand strak |

Het veereffect is dus in de praktijk een iOS-effect; op Android/desktop is het
vooral het voorkomen van doorschieten.

---

## 8. Minimale implementatie

```tsx
const lijstRef = useRef<HTMLDivElement | null>(null);

<div
  ref={lijstRef}
  className="lijst"
  style={{ touchAction: "pan-y", userSelect: "none" }}
>
  <ul>{items.map(…)  }</ul>
  <span aria-hidden="true" className="block h-px" />
</div>
```

```css
:root { --lijst-top: 190px; }          /* wordt per scherm gemeten */
.lijst {
  overflow-y: auto;
  overscroll-behavior-y: contain;
  -webkit-overflow-scrolling: touch;
  max-height: calc(100dvh - var(--lijst-top) - 88px - env(safe-area-inset-bottom));
}
```

De waarde `88px` is de onderruimte voor de vaste menubalk; vervang die door de
werkelijke hoogte (plus marge) in jouw app.
