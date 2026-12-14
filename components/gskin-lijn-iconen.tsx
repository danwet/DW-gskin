"use client";

import { Play } from "lucide-react";
import { NavIcon } from "./nav-iconen";
import { useInbox } from "./AgentInbox";
import type { MailAssessment } from "@/lib/agent/types";

/**
 * Klein icoontje op de eerste regel van een lijstitem (Exquisite + Minimal).
 * YouTube → play (rood zodra die video speelt); artikel → krant;
 * e-mail → open/gesloten envelop (gelezen/ongelezen) of scan.
 */

export function ArtikelLijnIcoon({ youtube, actief }: { youtube?: string; actief: boolean }) {
  if (youtube) {
    // Zodra de video speelt (of pauzeert) staat de play/pauze-knop naast het
    // Media-label; het icoontje op de kaart valt dan weg.
    if (actief) return null;
    return (
      <span className="gskin2-lijn-icoon">
        <Play size={11} strokeWidth={2} fill="currentColor" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className="gskin2-lijn-icoon">
      <NavIcon name="article" active={false} size={13} stroke={1.6} />
    </span>
  );
}

export function MailLijnIcoon({ item, nieuweMail = false }: { item: MailAssessment; nieuweMail?: boolean }) {
  const inbox = useInbox();
  const naam = item.source === "scan" ? "scan" : (nieuweMail || inbox.ongelezenIds.includes(item.conversationId)) ? "mail" : "mail-open";
  return (
    <span className={`gskin2-lijn-icoon${nieuweMail && naam === "mail" ? " gskin2-nieuwe-envelop" : ""}`}
      title={nieuweMail ? "Nieuwe mail" : undefined}>
      {nieuweMail && <span className="sr-only">Nieuwe mail</span>}
      <NavIcon name={naam} active={false} size={13} stroke={1.6} />
    </span>
  );
}
