"use client";

import { Pause, Play } from "lucide-react";
import { NavIcon } from "./nav-iconen";
import { useInbox } from "./AgentInbox";
import type { MailAssessment } from "@/lib/agent/types";

/**
 * Klein icoontje op de eerste regel van een lijstitem (Exquisite + Minimal).
 * YouTube → play (rood zodra die video speelt); artikel → krant;
 * e-mail → open/gesloten envelop (gelezen/ongelezen) of scan.
 */

export function ArtikelLijnIcoon({ youtube, speelt = false, gepauzeerd = false, laatstBekeken = false }: {
  youtube?: string; speelt?: boolean; gepauzeerd?: boolean;
  /** Laatst bekeken video: rood pijltje, ook als die al eens is afgekeken. */
  laatstBekeken?: boolean;
}) {
  if (youtube) {
    // Paars play-pijltje vóór het kanaal; rood play/pauze terwijl de video actief is
    // of rood bij de laatst bekeken video, ook na herstart of herkijken.
    if (gepauzeerd) {
      return (
        <span className="gskin2-lijn-icoon gskin2-lijn-icoon--play" data-gepauzeerd="true">
          <Pause size={11} strokeWidth={2} fill="currentColor" aria-hidden="true" />
        </span>
      );
    }
    return (
      <span className="gskin2-lijn-icoon gskin2-lijn-icoon--play"
        data-speelt={speelt ? "true" : undefined}
        data-laatst-bekeken={laatstBekeken ? "true" : undefined}>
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
