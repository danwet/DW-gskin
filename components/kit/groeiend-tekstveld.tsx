"use client";

import { useCallback, useLayoutEffect, useRef, type ComponentPropsWithoutRef } from "react";

type Props = Omit<ComponentPropsWithoutRef<"textarea">, "value"> & { value: string };

function pasHoogteAan(veld: HTMLTextAreaElement) {
  veld.style.height = "";
  if (veld.scrollHeight > veld.clientHeight) {
    const rand = veld.offsetHeight - veld.clientHeight;
    veld.style.height = `${veld.scrollHeight + rand}px`;
  }
}

export function GroeiendTekstveld({ value, className = "", ...props }: Props) {
  const veld = useRef<HTMLTextAreaElement>(null);

  const koppelVeld = useCallback((element: HTMLTextAreaElement | null) => {
    veld.current = element;
    if (!element) return;
    pasHoogteAan(element);

    let vorigeBreedte = element.clientWidth;
    const kijker = new ResizeObserver(() => {
      const breedte = element.clientWidth;
      if (breedte === vorigeBreedte) return;
      vorigeBreedte = breedte;
      pasHoogteAan(element);
    });
    kijker.observe(element);

    return () => {
      kijker.disconnect();
      veld.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (veld.current) pasHoogteAan(veld.current);
  }, [value]);

  return <textarea {...props} ref={koppelVeld} value={value} className={`box-border resize-none overflow-hidden ${className}`} />;
}
