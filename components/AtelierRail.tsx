"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { motion, Reorder } from "framer-motion";
import {knipTakenOnderKop} from "@/lib/rail-sticky";
import {startAchtergrondPoll,BESPAAR_INTERVAL} from "@/lib/achtergrond-poll";
import { useTakenRealtime } from "@/lib/use-realtime";
import { useApp } from "./AppProvider";
import { PlanDialog } from "./PlanDialog";
import { useGskinDocumentvel } from "./GskinDocumentvel";
import { ShipmentsPanel } from "./ShipmentsPanel";
import type { VerwijderdeMail } from "@/lib/agent/incasso";
import { locatieLabel } from "@/lib/adres";
import { formatHourMinute } from "@/lib/greeting";
import { startOfLogicalDay } from "@/lib/day-boundary";
import { dagLabel, dashboardDate, dashboardDateOf, shiftDag } from "@/lib/tasks/day";
import type { Task } from "@/lib/tasks/types";
import type { CalendarEvent } from "@/lib/types";
import type { MailAssessment } from "@/lib/agent/types";

const minutenVanTijd = (tijd?: string | null) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(tijd ?? "");
  return match ? Number(match[1]) * 60 + Number(match[2]) : 0;
};

/** Sorteer: nieuwe taken bovenaan, afgevinkt onderaan (laatst afgevinkt eerst). */
function sorteerTaken(taken: Task[]): Task[] {
  return [...taken].sort((a, b) => {
    // Afgevinkte taken blijven tot de 05:00-wissel in beeld, maar zakken naar
    // onderen zodat de open taken bovenaan staan.
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    if (a.completed && b.completed) {
      // De laatst afgevinkte taak bovenaan de afgevinkte taken.
      const ac = a.completedAt ? Date.parse(a.completedAt) : 0;
      const bc = b.completedAt ? Date.parse(b.completedAt) : 0;
      if (ac !== bc) return bc - ac;
    }
    // Nieuwe taken (nog geen handmatige plek) staan bovenaan; nieuwste eerst.
    const ao = a.sortOrder ?? null;
    const bo = b.sortOrder ?? null;
    if ((ao === null) !== (bo === null)) return ao === null ? -1 : 1;
    // Handmatige volgorde (na slepen).
    if (ao !== null && bo !== null && ao !== bo) return ao - bo;
    if (a.dueDate && b.dueDate) {
      if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
      return minutenVanTijd(a.dueTime) - minutenVanTijd(b.dueTime);
    }
    if (a.dueDate) return -1;
    if (b.dueDate) return 1;
    // Zonder handmatige volgorde: de nieuwste taak bovenaan.
    return a.createdAt < b.createdAt ? 1 : -1;
  });
}

export function AtelierRail({
  items,
  verwijderd = [],
  dailyChanges,
  dailyAnswered,
  onTaken,
  gskin2Tools = false,
}: {
  onTaken?: (taken: Task[]) => void;
  gskin2Tools?: boolean;
  items: MailAssessment[];
  verwijderd?: VerwijderdeMail[];
  dailyChanges?: { date: string; orderStatus: number; paymentStatus: number };
  dailyAnswered?: { date: string; count: number };
}) {
  const { brief, ready, calendarError, refreshCalendar, settings, desktop } = useApp();
  // Eén pop-up met tabs; beide formulieren blijven gemonteerd zodat een
  // half ingevuld concept bewaard blijft bij het wisselen van tab.
  const [plan, setPlan] = useState<{ tab: "afspraak" | "todo"; event: CalendarEvent | null; task: Task | null } | null>(null);
  const rootRef = useRef<HTMLElement | null>(null);
  const documentvel = useGskinDocumentvel();
  const openPlan = (gebeurtenis: React.MouseEvent<HTMLButtonElement>, tab: "afspraak" | "todo", event: CalendarEvent | null, task: Task | null) => {
    if (documentvel) {
      documentvel.open(gebeurtenis, {
        sleutel: `plan:${tab}`,
        titel: tab === "afspraak" ? "Afspraak" : "Te doen",
        metKader: true,
        inhoud: <PlanDialog embedded beginTab={tab} event={event} task={task}
          onClose={() => documentvel.sluit()}
          onSavedAppointment={() => { void refreshCalendar(); }}
          onSavedTask={(t) => bewaarTaak(t)}
          onDeleteTask={verwijderTaakLokaal}
          onTaskError={(m) => setTakenFout(m)} />,
      });
      return;
    }
    setPlan({ tab, event, task });
  };
  const openAfspraak = (gebeurtenis: React.MouseEvent<HTMLButtonElement>, event: CalendarEvent | null) => openPlan(gebeurtenis, "afspraak", event, null);
  const openTaak = (gebeurtenis: React.MouseEvent<HTMLButtonElement>, task: Task | null) => openPlan(gebeurtenis, "todo", null, task);
  const [taken, setTaken] = useState<Task[]>([]);
  const [takenGeladen, zetTakenGeladen] = useState(false);
  useEffect(() => {
    if (takenGeladen) onTaken?.(taken);
  }, [taken, onTaken, takenGeladen]);
  const [takenFout, setTakenFout] = useState<string | null>(null);
  const [morgenOpen, zetMorgenOpen] = useState(true);
  const morgenInhoudId = useId();
  // Handmatige volgorde (ids) tijdens het slepen; taken blijven identiek.
  const [handmatigeOrde, setHandmatigeOrde] = useState<string[] | null>(null);
  // Tijdens het slepen mogen de andere rijen met een spring uitwijken;
  // daarbuiten is de layoutcorrectie direct (geen in-bounce bij het paneel).
  const [sleeptTaak, setSleeptTaak] = useState(false);
  // Net afgevinkte lijsttaken blijven even zichtbaar (met vinkje) zodat je ze
  // meteen weer open kunt zetten; na herladen zijn ze voltooid en weg.
  const [zichtbaarKlaar, setZichtbaarKlaar] = useState<Set<string>>(new Set());

  const vandaagDag = dashboardDate();
  const morgenDag = shiftDag(vandaagDag, 1);
  // Een taak met een geplande datum hoort niet in "Nog te doen": hij komt
  // vanzelf boven in Vandaag of Morgen als die dag aanbreekt.
  const inAgenda = (task: Task) => Boolean(task.dueDate);

  const laadTaken = useCallback(async () => {
    try {
      const response = await fetch("/api/tasks", { cache: "no-store" });
      const data = (await response.json().catch(() => null)) as { tasks?: Task[]; error?: string } | null;
      if (!response.ok) {
        setTakenFout(data?.error ?? "Taken konden niet worden geladen.");
        return;
      }
      setTakenFout(null);
      setTaken(data?.tasks ?? []);
    } catch {
      setTakenFout("Taken konden niet worden geladen.");
    } finally {
      zetTakenGeladen(true);
    }
  }, []);

  // Live-sync tussen schermen: zodra een ander apparaat een taak wijzigt of
  // versleept, halen we de taken (incl. de opgeslagen volgorde) opnieuw op.
  useTakenRealtime(() => {
    void laadTaken();
  });

  useEffect(()=>{const refresh=()=>{void laadTaken();};window.addEventListener("gskin:voice-task-saved",refresh);return()=>window.removeEventListener("gskin:voice-task-saved",refresh);},[laadTaken]);

  useEffect(()=>startAchtergrondPoll({desktop,normaal:30*60_000,vergrendeld:BESPAAR_INTERVAL.taken,run:laadTaken}),[desktop,laadTaken]);

  const verwijderTaakLokaal = (id: string) => {
    setTaken((huidig) => huidig.filter((entry) => entry.id !== id));
  };

  const bewaarTaak = (task: Task) => {
    setTaken((huidig) => {
      const bestaat = huidig.some((entry) => entry.id === task.id);
      return bestaat ? huidig.map((entry) => (entry.id === task.id ? task : entry)) : [...huidig, task];
    });
  };

  const taakPosities = useRef<Map<string, number> | null>(null);
  const taakAnimaties = useRef<Animation[]>([]);

  // Meet alleen rond een vinkactie, zodat slepen en het schuiven van het
  // zijpaneel hun bestaande layoutgedrag behouden.
  useLayoutEffect(() => {
    const vorige = taakPosities.current;
    taakPosities.current = null;
    if (!vorige) return;
    const rijen = rootRef.current?.querySelectorAll<HTMLElement>(".atelier-todos > [data-taak-id]");
    taakAnimaties.current.forEach(animatie => animatie.cancel());
    taakAnimaties.current = [];
    for (const rij of rijen ?? []) {
      const boven = vorige.get(rij.dataset.taakId ?? "");
      if (boven === undefined) continue;
      const kader = rij.getBoundingClientRect();
      const zoom = kader.width / rij.offsetWidth || 1;
      const afstand = (boven - kader.top) / zoom;
      if (Math.abs(afstand) < 1) continue;
      taakAnimaties.current.push(rij.animate(
        [{ translate: `0 ${afstand}px` }, { translate: "0 0" }],
        { duration: 250, easing: "cubic-bezier(.2,.8,.25,1)" },
      ));
    }
  }, [taken]);

  const vinkLijstTaak = (task: Task) => {
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const rijen = rootRef.current?.querySelectorAll<HTMLElement>(".atelier-todos > [data-taak-id]");
      taakPosities.current = new Map(Array.from(rijen ?? [], rij =>
        [rij.dataset.taakId ?? "", rij.getBoundingClientRect().top],
      ));
    }
    void toggleTaak(task);
  };

  const toggleTaak = async (task: Task) => {
    const nieuw = !task.completed;
    // completedAt meteen meegeven: anders sorteert de taak eerst onderaan
    // (geen afvinktijd) en schiet hij daarna alsnog naar de bovenkant van de
    // afgevinkte groep. Zo is het één beweging.
    const nu = new Date().toISOString();
    setTaken((huidig) =>
      huidig.map((entry) =>
        entry.id === task.id ? { ...entry, completed: nieuw, completedAt: nieuw ? nu : null } : entry,
      ),
    );
    if (nieuw) {
      if (!inAgenda(task)) setZichtbaarKlaar((huidig) => new Set(huidig).add(task.id));
    } else {
      setZichtbaarKlaar((huidig) => {
        const next = new Set(huidig);
        next.delete(task.id);
        return next;
      });
    }
    try {
      const response = await fetch("/api/tasks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: task.id, completed: nieuw }),
      });
      if (!response.ok) throw new Error();
      const data = (await response.json().catch(() => null)) as { task?: Task } | null;
      if (data?.task) bewaarTaak(data.task);
    } catch {
      // Terugdraaien als de server het niet aannam; verder stil blijven.
      setTaken((huidig) => huidig.map((entry) => (entry.id === task.id ? task : entry)));
      setZichtbaarKlaar((huidig) => {
        const next = new Set(huidig);
        if (task.completed && !inAgenda(task)) next.add(task.id);
        else next.delete(task.id);
        return next;
      });
    }
  };

  const vandaag = [...brief.events].sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));
  const morgen = [...(brief.tomorrowEvents ?? [])].sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));

  const takenOpDag = (dag: string) => taken.filter((task) => task.dueDate === dag);

  // Elke halve minuut verversen, zodat een afgelopen afspraak vanzelf een
  // vinkje in het bolletje krijgt.
  const [, setKlok] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setKlok((n) => n + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const isVoorbij = (event: CalendarEvent) =>
    Boolean(event.end) && !event.allDay && Date.now() >= Date.parse(event.end!);

  // Afgevinkte taak blijft zichtbaar tot de 05:00-wissel: dan valt de
  // voltooiingsdatum buiten de huidige logische dag en verdwijnt hij.
  const klaarVandaag = (task: Task) =>
    task.completedAt ? dashboardDateOf(task.completedAt) === vandaagDag : false;
  const basisTaken = taken.filter(
    (task) => !inAgenda(task) && (!task.completed || klaarVandaag(task) || zichtbaarKlaar.has(task.id)),
  );
  // Handmatige volgorde (ids) tijdens/na het slepen. Taak-objecten blijven zo
  // identiek tijdens de drag — dat voorkomt Reorder-desync en sprongen.
  const lijstTaken = handmatigeOrde
    ? [
        ...handmatigeOrde
          .map((id) => basisTaken.find((t) => t.id === id))
          .filter((t): t is Task => Boolean(t)),
        ...basisTaken.filter((t) => !handmatigeOrde.includes(t.id)),
      ]
    : sorteerTaken(basisTaken);

  const startOfToday = startOfLogicalDay();
  const isToday = (iso?: string) => Boolean(iso) && new Date(iso!).getTime() >= startOfToday.getTime();
  const today = startOfToday.toLocaleDateString("sv-SE");
  const startOfPaymentWindow = startOfToday.getTime() - 24 * 60 * 60 * 1000;
  const orderChanges = dailyChanges?.date === today ? dailyChanges.orderStatus : 0;
  const paymentChanges = dailyChanges?.date === today ? dailyChanges.paymentStatus : 0;

  let beantwoord = 0;
  let bestellingen = 0;
  let betaald = 0;
  let afgehandeld = 0;
  let gescand = 0;
  for (const item of items) {
    if (item.source === "scan" && isToday(item.receivedAt)) gescand += 1;
    if (item.sentAt && isToday(item.sentAt)) beantwoord += 1;
    if (item.purchase || item.payment) {
      const grens = item.payment ? startOfPaymentWindow : startOfToday.getTime();
      if (Date.parse(item.receivedAt) >= grens) bestellingen += 1;
    }
    if (item.handledByUser && isToday(item.handledAt ?? item.paidAt)) {
      const echtBetaald =
        Boolean(item.paidAt && isToday(item.paidAt)) || item.invoice?.paymentStatus === "paid_confirmed";
      if (item.invoice && echtBetaald) betaald += 1;
      else afgehandeld += 1;
    }
  }
  if (dailyAnswered?.date === today) beantwoord = Math.max(beantwoord, dailyAnswered.count);
  const verwijderdVandaag = verwijderd.filter((regel) => isToday(regel.at)).length;
  const takenAfgerond = taken.filter(
    (task) => task.completed && task.completedAt && dashboardDateOf(task.completedAt) === vandaagDag,
  ).length;

  const vinkKnop = (aan: boolean, onClick: () => void, label: string) => (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={aan}
      className={"atelier-vink focus-ring" + (aan ? " is-aan" : "")}
    >
      <span className="atelier-vink-bol">
        {aan ? (
          <svg viewBox="0 0 16 16" width="8" height="8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
          </svg>
        ) : null}
      </span>
    </button>
  );

  const dagSectie = (label: string, dag: string, events: CalendarEvent[]) => {
    const rijen = [
      ...events.map((event) => ({ soort: "event" as const, minuut: event.allDay ? -1 : event.hour * 60 + event.minute, event })),
      ...takenOpDag(dag).map((task) => ({ soort: "taak" as const, minuut: task.dueTime ? minutenVanTijd(task.dueTime) : -1, task })),
    ].sort((a, b) => a.minuut - b.minuut);
    if (rijen.length === 0) return null;
    const isMorgen = dag === morgenDag;
    const rijenLijst = (
      <div className="atelier-dag-rijen">
        {rijen.map((rij) =>
          rij.soort === "event" ? (
            <div key={`e-${rij.event.id}`} className="atelier-event">
              <time>{rij.event.allDay ? "Hele dag" : formatHourMinute(rij.event.hour, rij.event.minute)}</time>
              <span className="atelier-event-tekst">
                <span className="atelier-event-titel">
                  <span className={"atelier-agenda-bal" + (isVoorbij(rij.event) ? " is-voorbij" : "")} aria-hidden>
                    {isVoorbij(rij.event) ? (
                      <svg className="atelier-agenda-vink" viewBox="0 0 16 16" width="8" height="8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
                      </svg>
                    ) : null}
                  </span>
                  <button type="button" className="atelier-event-knop focus-ring" aria-haspopup={documentvel?"dialog":undefined} data-gskin-document-list-bron={documentvel?"":undefined} onClick={(gebeurtenis) => openAfspraak(gebeurtenis, rij.event)}>
                    <b>{rij.event.title}</b>
                  </button>
                </span>
                {locatieLabel(rij.event.location) ? <small>{locatieLabel(rij.event.location)}</small> : null}
              </span>
            </div>
          ) : (
            <div key={`t-${rij.task.id}`} className={"atelier-taak" + (rij.task.completed ? " is-klaar" : "")}>
              <time>{rij.task.dueTime ?? "Hele dag"}</time>
              <div className="atelier-taak-regel">
                {vinkKnop(rij.task.completed, () => void toggleTaak(rij.task), rij.task.completed ? "Weer openzetten" : "Afvinken")}
                <button type="button" className="atelier-taak-titel focus-ring" aria-haspopup={documentvel?"dialog":undefined} data-gskin-document-list-bron={documentvel?"":undefined} onClick={(gebeurtenis) => openTaak(gebeurtenis, rij.task)}>
                  {rij.task.title}
                </button>
              </div>
            </div>
          ),
        )}
      </div>
    );
    return (
      <section className="atelier-day" data-agenda-vandaag={dag === vandaagDag ? "" : undefined} data-agenda-morgen={dag === morgenDag ? "" : undefined} key={label}>
        <h3>
          {isMorgen ? (
            <button
              type="button"
              className="atelier-dag-knop focus-ring"
              aria-expanded={morgenOpen}
              aria-controls={morgenInhoudId}
              onClick={() => zetMorgenOpen((open) => !open)}
            >
              {label}
              <span className={"atelier-dag-pijl" + (morgenOpen ? " is-open" : "")} aria-hidden="true">
                <svg viewBox="0 0 10 6" width="9" height="6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M1 5 5 1l4 4" /></svg>
              </span>
            </button>
          ) : label}
        </h3>
        {isMorgen ? (
          <div id={morgenInhoudId} className={"atelier-dag-inhoud" + (morgenOpen ? "" : " is-dicht")} inert={!morgenOpen}>
            <div className="atelier-dag-inhoud-binnen">{rijenLijst}</div>
          </div>
        ) : rijenLijst}
      </section>
    );
  };

  // Sleep-reorder zonder animatie: de volgorde schuift direct mee, het item
  // blijft netjes onder de aanwijzer. Geen framer-layoutprojectie, dus geen
  // Tijdens het slepen de volgorde live bijwerken via een id-lijst; de taken
  // zelf blijven dezelfde objecten (anders desynchroniseert Reorder).
  const herorden = (nieuw: Task[]) => {
    setHandmatigeOrde(nieuw.map((t) => t.id));
  };
  // Bij loslaten de volgorde definitief toepassen en bewaren. De layout-spring
  // blijft nog even aan, zodat een afgevinkte taak die de sortering terugzet
  // net zo vloeiend naar onderen zakt als de andere rijen tijdens het slepen.
  const klaarMetSlepen = () => {
    if (!handmatigeOrde) {
      setSleeptTaak(false);
      return;
    }
    const orde = handmatigeOrde;
    setHandmatigeOrde(null);
    const metOrde = orde.map((id, i) => ({ id, sortOrder: i }));
    setTaken((huidig) =>
      huidig.map((taak) => {
        const n = metOrde.find((x) => x.id === taak.id);
        return n ? { ...taak, sortOrder: n.sortOrder } : taak;
      }),
    );
    void fetch("/api/tasks", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order: orde }),
    }).catch(() => undefined);
    window.setTimeout(() => setSleeptTaak(false), 350);
  };

  // Meet de tijdlijn per dag: van boven de dag (naast "Hele dag"/het tijdstip)
  // tot het midden van het laatste balletje. Ook één bolletje krijgt het
  // opstaande stukje, ook als het een taak is.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const teken = () => {
      root.querySelectorAll<HTMLElement>(".atelier-dag-rijen").forEach((lijst) => {
        const bolletjes = lijst.querySelectorAll(".atelier-agenda-bal, .atelier-vink-bol");
        if (bolletjes.length === 0) {
          lijst.style.setProperty("--lijn-hoogte", "0px");
          return;
        }
        const kader = lijst.getBoundingClientRect();
        const laatste = bolletjes[bolletjes.length - 1].getBoundingClientRect();
        // De rechthoeken zijn al ingezoomd. CSS schaalt de lijn zelf ook.
        const zoom = lijst.currentCSSZoom || kader.width / lijst.offsetWidth || 1;
        const top = parseFloat(getComputedStyle(lijst).getPropertyValue("--lijn-top"));
        const einde = (laatste.top + laatste.height / 2 - kader.top) / zoom;
        lijst.style.setProperty("--lijn-hoogte", `${Math.max(0, einde - top)}px`);
      });
    };
    teken();
    const frame = requestAnimationFrame(teken);
    const kijker = new ResizeObserver(() => teken());
    kijker.observe(root);
    window.addEventListener("resize", teken);
    return () => {
      cancelAnimationFrame(frame);
      kijker.disconnect();
      window.removeEventListener("resize", teken);
    };
  }, [taken, brief.events, brief.tomorrowEvents]);

  // One continuous glass behind the sticky task title. Hide only the portion
  // of scrolling rows behind it, not another dark/blurred rectangular panel.
  useLayoutEffect(()=>{
    const root=rootRef.current;if(!gskin2Tools||!desktop||!root)return;
    const scroll=root.querySelector<HTMLElement>(".atelier-rail-scroll"),kop=root.querySelector<HTMLElement>(".atelier-todo-kop"),section=root.querySelector<HTMLElement>(".atelier-todo-sectie");if(!scroll||!kop||!section)return;
    let frame=0;const teken=()=>{frame=0;knipTakenOnderKop(kop,section);};
    const plan=()=>{if(!frame)frame=requestAnimationFrame(teken);};teken();scroll.addEventListener("scroll",plan,{passive:true});const watcher=new ResizeObserver(plan);[scroll,kop,section].forEach(el=>watcher.observe(el));return()=>{cancelAnimationFrame(frame);watcher.disconnect();scroll.removeEventListener("scroll",plan);};
  },[desktop,gskin2Tools,lijstTaken.length,takenFout]);

  return (
    <section ref={rootRef} className="atelier-rail" aria-label="Agenda, to-do's en weggewerkt">
      {gskin2Tools && <div data-gskin2-rail-actions className="gskin2-rail-actions" />}
      <div className="atelier-rail-kop">
        <div className="atelier-between">
          <h2>Op de <span className="atelier-agenda-woord">agenda.</span>{gskin2Tools && <span data-gskin2-grondlijn aria-hidden="true" />}</h2>
          <button type="button" className="atelier-round glas-als-menubalk" onClick={(gebeurtenis) => openAfspraak(gebeurtenis, null)} aria-label="Afspraak toevoegen" title="Afspraak toevoegen">
            +
          </button>
        </div>
        {!ready ? (
          <p className="atelier-rail-leeg">Agenda wordt geladen…</p>
        ) : calendarError ? (
          <p className="atelier-rail-leeg">{calendarError}</p>
        ) : (
          <div className="atelier-events">
            {dagSectie("Vandaag", vandaagDag, vandaag)}
            {dagSectie("Morgen", morgenDag, morgen)}
            {vandaag.length === 0 && morgen.length === 0 && takenOpDag(vandaagDag).length === 0 && takenOpDag(morgenDag).length === 0 ? (
              <p className="atelier-rail-leeg">Lekker niks</p>
            ) : null}
          </div>
        )}
      </div>

      <div className="atelier-rail-scroll">
      <div className="atelier-todo-sectie">
      <div className={"atelier-between atelier-todo-kop" + (gskin2Tools ? " kleef-schaduw" : "")}>
        <h2>Nog te <span className="atelier-todo-woord">doen.</span></h2>
        <button type="button" className="atelier-round glas-als-menubalk" onClick={(gebeurtenis) => openTaak(gebeurtenis, null)} aria-label="To-do toevoegen" title="To-do toevoegen">
          +
        </button>
      </div>
      {takenFout ? <p className="atelier-rail-leeg">{takenFout}</p> : null}
      {lijstTaken.length === 0 ? (
        <p className="atelier-rail-leeg">Niks te doen</p>
      ) : (
        <Reorder.Group axis="y" as="div" values={lijstTaken} onReorder={herorden} className="atelier-todos">
          {lijstTaken.map((task) => (
            <Reorder.Item
              key={task.id}
              as="div"
              value={task}
              data-taak-id={task.id}
              // Tijdens het slepen een spring, zodat de rij eronder vloeiend
              // uitwijkt; daarbuiten direct (geen in-bounce bij het paneel).
              transition={{ layout: sleeptTaak ? { type: "spring", stiffness: 500, damping: 40 } : { duration: 0 } }}
              onDragStart={() => setSleeptTaak(true)}
              onDragEnd={() => klaarMetSlepen()}
              className={"atelier-todo" + (task.completed ? " is-klaar" : "")}
            >
              {vinkKnop(task.completed, () => vinkLijstTaak(task), task.completed ? "Weer openzetten" : "Afvinken")}
              <button type="button" className="atelier-todo-tekst focus-ring" aria-haspopup={documentvel?"dialog":undefined} data-gskin-document-list-bron={documentvel?"":undefined} onClick={(gebeurtenis) => openTaak(gebeurtenis, task)}>
                <span>{task.title}</span>
                {task.dueDate ? (
                  <small>{dagLabel(task.dueDate, vandaagDag)}{task.dueTime ? ` · ${task.dueTime}` : ""}</small>
                ) : null}
              </button>
            </Reorder.Item>
          ))}
        </Reorder.Group>
      )}
      </div>

      <ShipmentsPanel items={items} verwijderd={verwijderd} leegVerbergen />
      {settings.toonWeggewerkt ? <>
      <h2>Weg<span className="atelier-gewerkt-woord">gewerkt</span></h2>
      {beantwoord > 0 ? (
        <p><b>{beantwoord}</b> {beantwoord === 1 ? "bericht beantwoord" : "berichten beantwoord"}</p>
      ) : null}
      {bestellingen > 0 ? (
        <p><b>{bestellingen}</b> {bestellingen === 1 ? "bestelling verwerkt" : "bestellingen verwerkt"}</p>
      ) : null}
      {betaald > 0 ? (
        <p><b>{betaald}</b> {betaald === 1 ? "factuur betaald" : "facturen betaald"}</p>
      ) : null}
      {afgehandeld > 0 ? (
        <p><b>{afgehandeld}</b> {afgehandeld === 1 ? "bericht afgehandeld" : "berichten afgehandeld"}</p>
      ) : null}
      {takenAfgerond > 0 ? (
        <p><b>{takenAfgerond}</b> {takenAfgerond === 1 ? "taak afgerond" : "taken afgerond"}</p>
      ) : null}
      {verwijderdVandaag > 0 ? (
        <p><b>{verwijderdVandaag}</b> {verwijderdVandaag === 1 ? "bericht verwijderd" : "berichten verwijderd"}</p>
      ) : null}
      {orderChanges > 0 ? <p><b>{orderChanges}</b> orderstatus bijgewerkt</p> : null}
      {paymentChanges > 0 ? <p><b>{paymentChanges}</b> betaalstatus bijgewerkt</p> : null}
      {gescand > 0 ? <p><b>{gescand}</b> {gescand === 1 ? "factuur gescand" : "facturen gescand"}</p> : null}
      {beantwoord + bestellingen + betaald + afgehandeld + takenAfgerond + verwijderdVandaag + orderChanges + paymentChanges + gescand === 0 ? (
        <p>Nog niks gedaan vandaag</p>
      ) : null}
      </> : null}
      <div className="atelier-rail-ruimte" aria-hidden="true" />
      </div>

      {plan ? (
        <PlanDialog
          beginTab={plan.tab}
          event={plan.event}
          task={plan.task}
          onClose={() => setPlan(null)}
          // De popup sluit zichzelf met de animatie; hier alleen verversen.
          onSavedAppointment={() => {
            void refreshCalendar();
          }}
          onSavedTask={(task) => {
            bewaarTaak(task);
          }}
          onDeleteTask={verwijderTaakLokaal}
          onTaskError={(message) => setTakenFout(message)}
        />
      ) : null}
    </section>
  );
}
