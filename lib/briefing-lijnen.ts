import type { SamAudioMeter } from "./sam-stem";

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

export const DENK_PROFIEL = { periode:1.50, lijndikte:2.05, pulsduur:2.15, tussen:.30, begin:.10 } as const;
const ECG_KNOPEN = [[-.043,0],[-.008,-25],[.009,11],[.036,0]] as const;
/** Exact het door Daniel goedgekeurde ECG: twee vloeiende slagen zonder bijgolven, vanaf 10%. */
export function denkPulse(x:number, fase:number, vorigeCyclus=true) {
  const u=x/900;
  if(u<=DENK_PROFIEL.begin)return 90;
  const envelop=Math.pow(Math.max(0,Math.sin(Math.PI*u)),.78);
  const tijd=fase*DENK_PROFIEL.periode;
  const slag=(start:number,kracht:number)=>{
    const a=(tijd-start)/DENK_PROFIEL.pulsduur;
    if(a<=0||a>=1)return 0;
    const center=1.2*a-.10,q=(center-DENK_PROFIEL.begin)/(1-DENK_PROFIEL.begin);
    if(q<=0||q>=1)return 0;
    const z=u-center;
    let golf=0;
    for(let i=1;i<ECG_KNOPEN.length;i++){
      const [x0,y0]=ECG_KNOPEN[i-1],[x1,y1]=ECG_KNOPEN[i];
      if(z>=x0&&z<=x1){const p=(z-x0)/(x1-x0),smooth=p*p*(3-2*p);golf=y0+(y1-y0)*smooth;break;}
    }
    const peak=.36,phase=q<peak?q/peak:(1-q)/(1-peak);
    const gain=Math.sin(Math.PI*.5*phase)**2;
    const left=Math.min(1,(u-DENK_PROFIEL.begin)/.025);
    return kracht*gain*left*left*(3-2*left)*golf;
  };
  const vorige=vorigeCyclus?slag(-DENK_PROFIEL.periode,1)+slag(-DENK_PROFIEL.periode+DENK_PROFIEL.tussen,.86):0;
  return 90+(180/88)*envelop*(slag(0,1)+slag(DENK_PROFIEL.tussen,.86)+vorige);
}
export const HERHAAL_VENSTER_MS=30_000;
export function herhaalBinnenVenster(moment:number,nu=Date.now()){return nu>=moment&&nu-moment<=HERHAAL_VENSTER_MS;}
/** Een voorbereide briefing/replay houdt voorrang; de stille lijn opent Phonic. */
export function lijnKlikActie(phonicAan:boolean, boodschapGereed:boolean, herhaalbaar:boolean): "live" | "briefing" {
  return phonicAan && !boodschapGereed && !herhaalbaar ? "live" : "briefing";
}
export type LijnStatus = "rust" | "gereed" | "denkt" | "luistert" | "spreekt";
export function lijnStatus(heeftBoodschap: boolean, speeltAudio: boolean, denkt = false): LijnStatus {
  return speeltAudio ? "spreekt" : denkt ? "denkt" : heeftBoodschap ? "gereed" : "rust";
}
/** Een actieve verbinding mag nooit als rust of als wachtende briefing ogen. */
export function liveLijnStatus(live: {active:boolean;state:string}, heeftBoodschap:boolean, speeltAudio:boolean, denkt:boolean):LijnStatus {
  return live.active ? (live.state === "speaking" ? "spreekt" : live.state === "listening" ? "luistert" : "denkt") : lijnStatus(heeftBoodschap,speeltAudio,denkt);
}
const begrens = (x: number) => Math.max(0, Math.min(1, x));
/** Werkelijke AVAudioPlayer-luidheid in dB; stilte levert exact nul op. */
export function spraakAmplitude(meter: SamAudioMeter): number {
  const db = (d: number) => Number.isFinite(d) ? begrens((d + 54) / 45) : 0;
  return db(meter.gemiddeld) * .78 + db(meter.piek) * .22;
}
export function spraakSinus(x: number, lijn: number, aantal: number, fase: number, nevenFase: number, amplitude: number) {
  const u = x / 900;
  const envelop = Math.pow(Math.max(0, Math.sin(Math.PI * u)), .7);
  const positie = 2 * Math.PI * u * 2.45;
  const spreiding = lijn - (aantal - 1) / 2;
  const golf = Math.sin(positie - fase + spreiding * .46) + .23 * Math.sin(positie * 2.06 + nevenFase + spreiding * .28);
  return 90 + envelop * (spreiding * 1.8 + amplitude * (49 * golf + spreiding * 2.5));
}

/** Veranker de linker fade aan het daadwerkelijke einde van de titel, ook bij zoom/resizes. */
export function plaatsLijnenspel(plek:HTMLElement) {
  const hero=plek.parentElement;
  const titel=hero?.querySelector<HTMLElement>(".gskin2-hero-heading h1");
  if(!hero||!titel)return ()=>{};
  let weg=false;
  const meet=()=>{
    if(weg)return;
    const rect=hero.getBoundingClientRect();
    const schaal=hero.offsetWidth>0?rect.width/hero.offsetWidth:1;
    const range=document.createRange();
    range.selectNodeContents(titel);
    const tekstrechthoek=range.getBoundingClientRect();
    const x=(tekstrechthoek.right-rect.left)/Math.max(.01,schaal)+12;
    if(Number.isFinite(x)&&x>0)plek.style.setProperty("--gskin-briefing-start",x.toFixed(2)+"px");
  };
  meet();
  const kijker=new ResizeObserver(meet);
  kijker.observe(hero);kijker.observe(titel);
  window.addEventListener("resize",meet);
  void document.fonts?.ready.then(meet);
  return()=>{weg=true;kijker.disconnect();window.removeEventListener("resize",meet);plek.style.removeProperty("--gskin-briefing-start");};
}

const asset = "/atelier-lijnen.svg";
const rustAsset = "/atelier-lijnen-rust.svg";
let bron: Promise<[string,string]> | undefined;

export async function maakLijnbeweging(svg: SVGSVGElement, leesMeter: () => SamAudioMeter) {
  bron ??= Promise.all([asset,rustAsset].map(async url => {
    const antwoord=await fetch(url);
    if (!antwoord.ok) throw new Error("Lijnenspel niet beschikbaar");
    return antwoord.text();
  }) as [Promise<string>,Promise<string>]).catch(fout => { bron = undefined; throw fout; });
  const [animatie,rust]=await bron;
  const parser=new DOMParser();
  const doc = parser.parseFromString(animatie, "image/svg+xml");
  const rustPaden=[...parser.parseFromString(rust,"image/svg+xml").querySelectorAll("path")];
  const lees = (pad: string) => [...pad.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)];
  const paden = [...doc.querySelectorAll("path")].map((pad,lijn) => {
    const basis = rustPaden[lijn].getAttribute("d")!;
    const punten = lees(basis);
    const xs = punten.map(punt => Number(punt[1]));
    const ys = punten.map(punt => Number(punt[2]));
    const origineel=lees(pad.getAttribute("d")!);
    if(origineel.length!==punten.length||origineel.some((punt,i)=>Number(punt[1])!==xs[i]))throw new Error("Lijnenspelgeometrie komt niet overeen");
    // Het evenwichtige nieuwe rustbeeld is de basis. Bewaar de relatieve
    // beweging uit de oorspronkelijke weave voor de wachtende briefing.
    const frames = pad.querySelector("animate")!.getAttribute("values")!.split(";")
      .map(frame => lees(frame).map((punt,i) => ys[i]+Number(punt[2])-Number(origineel[i][2])));
    const element = document.createElementNS("http://www.w3.org/2000/svg", "path");
    for (const naam of ["d", "stroke", "stroke-width"]) element.setAttribute(naam, pad.getAttribute(naam)!);
    element.setAttribute("d",basis);
    element.setAttribute("stroke-width", "1.15");
    element.style.setProperty("--lijnkleur", pad.getAttribute("stroke")!);
    return { element, basis, xs, ys, frames };
  });
  if (!paden.length) throw new Error("Geen lijnen gevonden");
  svg.replaceChildren(...paden.map(pad => pad.element));

  const beperkt = matchMedia("(prefers-reduced-motion: reduce)");
  let stemming: Stemming = "rust";
  let status: LijnStatus = "rust";
  let verbindingOpen = false;
  let fase = 0, pulsFase = 0, spraakFase = 0, spraakNevenFase = 0, amplitude = 0;
  let niveau = 0, vanaf = 0, doel = 0, morf = 0, morfVanaf = 0, morfDoel = 0;
  let puls = 0, pulsVanaf = 0, pulsDoel = 0, pulsHeeftVorige = false;
  let begin = 0, duur = 0, vorig = 0, raf = 0;
  let periode: number = profielen.rust[1];
  const pulsLijn = Math.floor((paden.length - 1) / 2);

  function teken(nu: number) {
    const dt = Math.min(34, nu - (vorig || nu));
    vorig = nu;
    const t = beperkt.matches || !duur ? 1 : Math.min(1, (nu - begin) / duur);
    const zacht = t * t * (3 - 2 * t);
    niveau = vanaf + (doel - vanaf) * zacht;
    morf = morfVanaf + (morfDoel - morfVanaf) * zacht;
    puls = pulsVanaf + (pulsDoel - pulsVanaf) * zacht;
    if(puls>0 || pulsDoel>0) {
      pulsFase+=dt/(DENK_PROFIEL.periode*1000);
      if(pulsFase>=1){pulsFase%=1;pulsHeeftVorige=true;}
    }
    periode += (Math.min(4.5, profielen[stemming][1]) - periode) * (1 - Math.exp(-dt / 170));
    fase = (fase + dt / (periode * 1000)) % 1;
    const werkelijk = status === "spreekt" ? spraakAmplitude(leesMeter()) : 0;
    // Een zachte bewegende basis tijdens luisteren en stille gaten in live spraak.
    const gemeten = status === "luistert" || (verbindingOpen && status === "spreekt") ? Math.max(.15,werkelijk) : werkelijk;
    amplitude += (gemeten - amplitude) * (1 - Math.exp(-dt / (gemeten > amplitude ? 45 : 165)));
    if (amplitude < .002) amplitude = 0;
    // Beide golven hebben een eigen fase. Omdat de tweede .61 maal zo
    // snel loopt, mag zij niet terugspringen als de eerste 2π passeert.
    const spraakStap = dt / 1000 * (2.1 + 8.5 * amplitude);
    spraakFase = (spraakFase + spraakStap) % (Math.PI * 2);
    spraakNevenFase = (spraakNevenFase + spraakStap * .61) % (Math.PI * 2);
    for (const [lijn, { element, basis, xs, ys, frames }] of paden.entries()) {
      // Eén zichtbare lijn bij volledig denken, zonder de SVG-paden te vervangen.
      // De overige zeven lijnen komen vloeiend terug bij spraak, gereed of rust.
      const mix = beperkt.matches ? 0 : puls;
      element.setAttribute("opacity", (lijn===pulsLijn ? 1 : 1-mix).toFixed(4));
      element.setAttribute("stroke-width", (1.15+(lijn===pulsLijn?(DENK_PROFIEL.lijndikte-1.15)*mix:0)).toFixed(3));
      if (beperkt.matches || (!niveau && !morf && !puls)) { element.setAttribute("d", basis); continue; }
      if (puls===1 && lijn!==pulsLijn) continue;
      const pos = fase * (frames.length - 1);
      const index = Math.floor(pos);
      const a = frames[index], b = frames[Math.min(frames.length - 1, index + 1)];
      const pad = xs.map((x, j) => {
        const actueel = a[j] + (b[j] - a[j]) * (pos - index);
        const weave = ys[j] + (actueel - ys[j]) * niveau * verdeling(stemming, x / 900);
        const sinus = spraakSinus(x, lijn, paden.length, spraakFase, spraakNevenFase, amplitude);
        const y = weave * (1 - morf - puls) + sinus * morf + (puls ? denkPulse(x,pulsFase,pulsHeeftVorige) * puls : 0);
        return (j ? "L" : "M") + x + " " + y.toFixed(2);
      }).join(" ");
      element.setAttribute("d", pad);
    }
    raf = !beperkt.matches && (status !== "rust" || t < 1) ? requestAnimationFrame(teken) : 0;
    if (!raf) vorig = 0;
  }

  const wijzig = () => { if (!raf) teken(performance.now()); };
  beperkt.addEventListener("change", wijzig);
  return {
    beweeg(volgend: LijnStatus, profiel: Stemming, live = false) {
      if (status === volgend && stemming === profiel && verbindingOpen === live && duur) return;
      verbindingOpen = live;
      // Start de gekozen impuls links. Tijdens een overgang niet resetten:
      // de lopende fase blijft ook bij snel wisselen van status behouden.
      if (volgend === "denkt" && puls === 0 && pulsDoel === 0) { pulsFase = 0; pulsHeeftVorige = false; }
      status = volgend;
      stemming = profiel;
      vanaf = niveau;
      morfVanaf = morf;
      pulsVanaf = puls;
      pulsDoel = status === "denkt" ? 1 : 0;
      doel = status === "gereed" ? .34 + .14 * profielen[profiel][0] : 0;
      morfDoel = status === "spreekt" || status === "luistert" ? 1 : 0;
      begin = performance.now();
      duur = status === "rust" ? 760 : status === "spreekt" ? 430 : status === "denkt" ? 650 : 460;
      wijzig();
    },
    ruimOp() {
      cancelAnimationFrame(raf);
      beperkt.removeEventListener("change", wijzig);
    },
  };
}
