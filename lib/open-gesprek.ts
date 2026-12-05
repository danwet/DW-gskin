"use client";

import { useRouter } from "next/navigation";
import { focusTabFor } from "@/lib/agent/focus-tab";
import { setFocusTab } from "@/lib/focus-tab";
import type { MailAssessment } from "@/lib/agent/types";

/** Waar een mail op dit moment thuishoort: bewaard, afgehandeld of in de focus. */
export function bestemmingVoor(item: MailAssessment): string {
  if (item.savedAt) return "/bewaren";
  if (item.archivedAt || item.handledByUser) return "/afgehandeld";
  return "/";
}

/**
 * Eén gedeelde actie voor "open dit gesprek waar het nu ook staat". Gebruikt
 * door het notificatiecentrum: de mail opent niet in een popup, maar op het
 * scherm waar hij thuishoort, met de kaart al uitgeklapt.
 */
export function useOpenGesprek() {
  const router = useRouter();
  return (item: MailAssessment) => {
    const doel = bestemmingVoor(item);
    // De focuspagina kiest dan meteen de tab waar deze kaart staat.
    if (doel === "/") setFocusTab(focusTabFor(item));
    router.push(`${doel}?open=${encodeURIComponent(item.conversationId)}`);
  };
}
