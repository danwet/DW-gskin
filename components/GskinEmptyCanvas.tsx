"use client";

import { useLayoutEffect, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";

export function GskinEmptyCanvas() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    const canvas = ref.current;
    const inhoud = canvas?.closest<HTMLElement>(".gskin2-daginhoud");
    const vooruitzicht = inhoud?.parentElement;
    if (!canvas || !inhoud || !vooruitzicht) return;
    const meet = () => {
      const tijdlijn = vooruitzicht.querySelector<HTMLElement>(".komend-schil");
      const onder = inhoud.getBoundingClientRect().bottom;
      const boven = tijdlijn?.getBoundingClientRect().top ?? onder;
      canvas.style.setProperty("--tijdlijn-ruimte", `${Math.max(0, onder - boven)}px`);
    };
    const resize = new ResizeObserver(meet);
    const volgTijdlijn = () => {
      resize.disconnect();
      resize.observe(inhoud);
      const tijdlijn = vooruitzicht.querySelector<HTMLElement>(".komend-schil");
      if (tijdlijn) resize.observe(tijdlijn);
      meet();
    };
    const observer = new MutationObserver(volgTijdlijn);
    observer.observe(vooruitzicht, { childList: true });
    volgTijdlijn();
    return () => { resize.disconnect(); observer.disconnect(); };
  }, []);

  return <motion.div ref={ref} className="gskin2-leeg-canvas"
    initial={{ opacity: 0, scale: reduced ? 1 : .97 }}
    animate={{ opacity: 1, scale: 1, transition: { duration: reduced ? 0 : .9, ease: "easeOut" } }}
    exit={{ opacity: 0, transition: { duration: reduced ? 0 : .25, ease: "easeOut" } }}>
    <div className="gskin2-leeg-illustratie">
      <img src="/focus-helemaal-bij.png" alt="Je bent helemaal bij." width={1536} height={1024} />
      <img src="/focus-helemaal-bij.png" alt="" aria-hidden="true" className="gskin2-leeg-contrast" width={1536} height={1024} />
    </div>
  </motion.div>;
}
