"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "@/components/kit/modal";
import { AppointmentDialog } from "./AppointmentDialog";
import { TaskDialog } from "./TaskDialog";
import type { CalendarEvent } from "@/lib/types";
import type { Task } from "@/lib/tasks/types";

type Tab = "afspraak" | "todo";
const VOLGORDE: Tab[] = ["afspraak", "todo"];

/**
 * Eén pop-up met twee formulieren. De panelen zitten in een native horizontaal
 * scrollvlak, net als de focus-tabs op het dashboard: een Magic Mouse-veeg
 * (deltaX) of een touch-swipe schuift de panelen, en het paarse streepje loopt
 * mee. Beide panelen blijven gemonteerd, dus concepten per tab blijven bewaard
 * en de hoogte staat vast.
 */
export function PlanDialog({
  beginTab,
  event,
  task,
  onClose,
  onSavedAppointment,
  onSavedTask,
}: {
  beginTab: Tab;
  event: CalendarEvent | null;
  task: Task | null;
  onClose: () => void;
  onSavedAppointment: () => void;
  onSavedTask: (task: Task) => void;
}) {
  const [tab, setTab] = useState<Tab>(beginTab);
  // Zolang de datumpicker open is, ligt de horizontale tab-veeg stil zodat de
  // kalender de links/rechts-veeg krijgt.
  const [pickerOpen, setPickerOpen] = useState(false);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const pagerRef = useRef<HTMLDivElement | null>(null);
  const lineRef = useRef<HTMLSpanElement | null>(null);
  const matenRef = useRef<{ links: number; breedte: number }[]>([]);
  const plaatsKlaar = useRef(false);

  const teken = useCallback((deel: number) => {
    const maten = matenRef.current;
    const lijn = lineRef.current;
    if (!lijn || maten.length < 2) return;
    const p = Math.max(0, Math.min(1, deel));
    const links = maten[0].links + p * (maten[1].links - maten[0].links);
    const breedte = maten[0].breedte + p * (maten[1].breedte - maten[0].breedte);
    lijn.style.left = `${links}px`;
    lijn.style.width = `${breedte}px`;
  }, []);

  const meet = useCallback(() => {
    const rij = tabsRef.current;
    if (!rij) return;
    const knoppen = Array.from(rij.querySelectorAll<HTMLButtonElement>("button.plan-tab"));
    matenRef.current = knoppen.map((knop) => ({ links: knop.offsetLeft, breedte: knop.offsetWidth }));
  }, []);

  // Beginpositie, meten en de streep tekenen.
  useEffect(() => {
    const pager = pagerRef.current;
    if (!pager) return;
    const index = VOLGORDE.indexOf(beginTab);
    let geplaatst = false;
    // Blijf positioneren tot de scroll écht op de juiste tab staat. Direct na
    // openen is de track soms nog niet breed genoeg en klemt de browser de
    // scroll terug naar 0; dan zou paneel 0 zichtbaar blijven bij tab 'Te doen'.
    const plaats = () => {
      const breedte = pager.clientWidth;
      if (!breedte) return false;
      const doel = Math.round(breedte * index);
      pager.scrollLeft = doel;
      if (Math.abs(pager.scrollLeft - doel) > 1) return false;
      meet();
      teken(index);
      geplaatst = true;
      plaatsKlaar.current = true;
      return true;
    };
    if (!plaats()) requestAnimationFrame(() => plaats());
    let frames = 0;
    const tik = () => {
      if (geplaatst) return;
      if (plaats()) return;
      if (frames++ < 300) requestAnimationFrame(tik);
    };
    requestAnimationFrame(tik);
    const kijker = new ResizeObserver(() => {
      if (!geplaatst) {
        plaats();
        return;
      }
      meet();
      teken(pager.clientWidth ? pager.scrollLeft / pager.clientWidth : index);
    });
    kijker.observe(pager);
    const track = pager.firstElementChild as HTMLElement | null;
    if (track) kijker.observe(track);
    if (tabsRef.current) {
      Array.from(tabsRef.current.querySelectorAll("button")).forEach((knop) => kijker.observe(knop));
    }
    return () => kijker.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Native scroll: Magic Mouse (deltaX) en touch schuiven de panelen, en de
  // streep volgt de tussenstand (net als de focus-tabs op het dashboard).
  const verwerkScroll = useCallback(() => {
    if (!plaatsKlaar.current) return;
    const pager = pagerRef.current;
    if (!pager || !pager.clientWidth) return;
    const deel = pager.scrollLeft / pager.clientWidth;
    teken(deel);
    const dichtbij = Math.max(0, Math.min(VOLGORDE.length - 1, Math.round(deel)));
    setTab((huidig) => (VOLGORDE[dichtbij] !== huidig ? VOLGORDE[dichtbij] : huidig));
  }, [teken]);

  useEffect(() => {
    const pager = pagerRef.current;
    if (!pager) return;
    const bij = () => {
      meet();
      verwerkScroll();
    };
    pager.addEventListener("scroll", bij, { passive: true });
    return () => pager.removeEventListener("scroll", bij);
  }, [meet, verwerkScroll]);

  const wissel = (naar: Tab) => {
    setTab(naar);
    const pager = pagerRef.current;
    if (!pager) return;
    const doel = pager.clientWidth * VOLGORDE.indexOf(naar);
    pager.scrollLeft = doel;
    teken(VOLGORDE.indexOf(naar));
  };

  return (
    <Modal open onOpenChange={(value) => !value && onClose()} title="" opInhoud>
      <div ref={tabsRef} className="atelier-tabs plan-tabs" role="tablist" aria-label="Afspraak of to-do">
        {VOLGORDE.map((waarde) => (
          <button
            key={waarde}
            type="button"
            className="plan-tab"
            role="tab"
            aria-selected={tab === waarde}
            aria-pressed={tab === waarde}
            onClick={() => wissel(waarde)}
          >
            {waarde === "afspraak" ? "Afspraak" : "Te doen"}
          </button>
        ))}
        <span ref={lineRef} className="plan-line" aria-hidden />
      </div>

      <div ref={pagerRef} className="plan-pager" style={{ overflowX: pickerOpen ? "hidden" : "auto" }}>
        <div className="plan-track">
          <div className="plan-pane" aria-hidden={tab !== "afspraak"} inert={tab !== "afspraak"}>
            <AppointmentDialog embedded actief={tab === "afspraak"} event={event} onClose={onClose} onSaved={onSavedAppointment} onPickerOpenChange={setPickerOpen} />
          </div>
          <div className="plan-pane" aria-hidden={tab !== "todo"} inert={tab !== "todo"}>
            <TaskDialog embedded actief={tab === "todo"} task={task} onClose={onClose} onSaved={onSavedTask} onPickerOpenChange={setPickerOpen} />
          </div>
        </div>
      </div>
    </Modal>
  );
}
