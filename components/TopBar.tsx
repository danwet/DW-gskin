"use client";

import { useSyncExternalStore } from "react";
import { Volume2,VolumeX } from "lucide-react";
import { leesSamMute,leesSamMuteAandacht,abonneerSamMute,zetSamMute } from "@/lib/sam-melding";
import { useApp } from "./AppProvider";
import { NotificationsBell } from "./NotificationsBell";
import { useNotificaties } from "./use-notificaties";
import { WeatherChip } from "./WeatherChip";

/**
 * Notification, undo, sync and weather. It lives in the shell so it sits at the
 * same spot on every page; the page that owns the inbox publishes the data.
 */
export function TopBar({ atelier = false, hideWeather = false }: { atelier?: boolean; hideWeather?: boolean } = {}) {
  const { topBar,desktop,account } = useApp();
  const muted=useSyncExternalStore(abonneerSamMute,leesSamMute,()=>false);
  const muteAandacht=useSyncExternalStore(abonneerSamMute,leesSamMuteAandacht,()=>false);
  // Op schermen zonder inbox (zoals Uploaden) haalt de bel zelf de berichten op,
  // zodat de knop overal hetzelfde werkt.
  const eigen = useNotificaties(!topBar);
  const undoable = Boolean(topBar?.undoable);

  return (
    <div data-topbar-rij className={atelier ? "flex items-center gap-3 md:gap-[14px]" : "flex items-center gap-3 md:gap-5"}>
      {/* Eén glas-eiland met het belletje; undo en sync zitten er niet meer in.
          Geen padding hier: de belknop zelf vult het eiland, zodat het hele
          zichtbare vlak klikbaar is. */}
      <div className={atelier ? "flex items-center" : "glas-balk mx-auto flex items-center rounded-full"}>
        {desktop&&account?.email&&<button type="button" aria-pressed={muted} aria-label={muted?(muteAandacht?"Sam is gemute · meldingen wachten":"Sam mag weer spontaan spreken"):"Sam stilzetten"} title={muted?(muteAandacht?"Sam is gemute · bewaarde meldingen wachten":"Sam is gemute · klik om meldingen toe te laten"):"Sam muten · geen spontane meldingen"} onClick={()=>void zetSamMute(!muted)} className={"focus-ring mr-1 grid h-9 w-9 place-items-center rounded-full hover:bg-black/[0.06] "+(muted?"text-[var(--muted)] bg-black/[0.06]":"text-[var(--ink)]")}>{muted?<VolumeX size={19} strokeWidth={1.7} className={muteAandacht?"focus-mute-meldingen":""}/>:<Volume2 size={19} strokeWidth={1.7}/>}</button>}
        <NotificationsBell
          items={topBar ? topBar.missedItems : eigen.gemist}
          newItems={topBar ? topBar.newItems : eigen.nieuw}
          ongelezenIds={topBar ? topBar.ongelezenIds : eigen.nieuw.map((item) => item.conversationId)}
          recent={topBar ? topBar.recent : []}
          onOpenNewItem={
            topBar
              ? topBar.onOpenNewItem
              : (item) => {
                  // Alleen als gelezen markeren; het navigeren doet de bel zelf.
                  eigen.markeerGelezen(item.conversationId);
                }
          }
          onMarkAllNewRead={topBar ? topBar.onMarkAllNewRead : eigen.markeerAllesGelezen}
        />
      </div>

      {/* Op een telefoon alleen temperatuur + icoon (zonder conditietekst). */}
      {!hideWeather && <div><WeatherChip atelier={atelier} /></div>}
    </div>
  );
}
