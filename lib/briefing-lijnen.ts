export const profielen = {
  rust: [.25, 6.4],
  aandacht: [.55, 4.8],
  nieuwsgierigheid: [.78, 4],
  reflectie: [.62, 6.2],
  geruststelling: [.50, 7.2],
  alertheid: [.96, 3.2],
  vreugde: [.86, 4.3],
} as const;

export type Stemming = keyof typeof profielen;

function verdeling(stemming: Stemming, x: number) {
  switch (stemming) {
    case "nieuwsgierigheid": return .5 + .5 * x;
    case "reflectie": return .67 + .33 * Math.sin(Math.PI * x);
    case "geruststelling": return .8 + .2 * Math.sin(Math.PI * x);
    case "vreugde": return .65 + .35 * Math.sin(Math.PI * x / 2);
    default: return 1;
  }
}

const asset = "/atelier-lijnen.svg";
let bron: Promise<string> | undefined;

export async function maakLijnbeweging(svg: SVGSVGElement) {
  bron ??= fetch(asset).then(antwoord => {
    if (!antwoord.ok) throw new Error("Lijnenspel niet beschikbaar");
    return antwoord.text();
  }).catch(fout => { bron = undefined; throw fout; });
  const doc = new DOMParser().parseFromString(await bron, "image/svg+xml");
  const lees = (pad: string) => [...pad.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)];
  const paden = [...doc.querySelectorAll("path")].map(pad => {
    const basis = pad.getAttribute("d")!;
    const punten = lees(basis);
    const xs = punten.map(punt => Number(punt[1]));
    const ys = punten.map(punt => Number(punt[2]));
    const frames = pad.querySelector("animate")!.getAttribute("values")!.split(";")
      .map(frame => lees(frame).map(punt => Number(punt[2])));
    const element = document.createElementNS(svg.namespaceURI, "path");
    for (const naam of ["d", "stroke", "stroke-width"]) element.setAttribute(naam, pad.getAttribute(naam)!);
    return { element, basis, xs, ys, frames };
  });
  if (!paden.length) throw new Error("Geen lijnen gevonden");
  svg.replaceChildren(...paden.map(pad => pad.element));

  const beperkt = matchMedia("(prefers-reduced-motion: reduce)");
  let stemming: Stemming = "rust";
  let fase = 0, niveau = 0, vanaf = 0, doel = 0, begin = 0, duur = 0, vorig = 0, raf = 0;
  let periode: number = profielen.rust[1];

  function teken(nu: number) {
    const dt = Math.min(34, nu - (vorig || nu));
    vorig = nu;
    const t = beperkt.matches || !duur ? 1 : Math.min(1, (nu - begin) / duur);
    niveau = vanaf + (doel - vanaf) * t * t * (3 - 2 * t);
    periode += (profielen[stemming][1] - periode) * (1 - Math.exp(-dt / 170));
    fase = (fase + dt / (periode * 1000)) % 1;
    for (const { element, basis, xs, ys, frames } of paden) {
      if (beperkt.matches || !niveau) { element.setAttribute("d", basis); continue; }
      const pos = fase * (frames.length - 1);
      const index = Math.floor(pos);
      const a = frames[index], b = frames[index + 1];
      element.setAttribute("d", xs.map((x, j) => {
        const actueel = a[j] + (b[j] - a[j]) * (pos - index);
        const y = ys[j] + (actueel - ys[j]) * niveau * verdeling(stemming, x / 900);
        return (j ? "L" : "M") + x + " " + y.toFixed(2);
      }).join(" "));
    }
    raf = !beperkt.matches && (doel > 0 || t < 1) ? requestAnimationFrame(teken) : 0;
    if (!raf) vorig = 0;
  }

  const wijzig = () => { if (!raf) teken(performance.now()); };
  beperkt.addEventListener("change", wijzig);
  return {
    beweeg(status: "wacht" | "spreekt" | "rust", profiel: Stemming) {
      stemming = profiel;
      vanaf = niveau;
      doel = status === "rust" ? 0 : status === "wacht" ? .12 : profielen[profiel][0];
      begin = performance.now();
      duur = status === "rust" ? 760 : 340;
      wijzig();
    },
    ruimOp() {
      cancelAnimationFrame(raf);
      beperkt.removeEventListener("change", wijzig);
    },
  };
}
