"use client";

import { useSyncExternalStore } from "react";
import {SamMuteKnop,WebSamMuteKnop} from "./SamMuteKnop";
import {useBredeInstellingen} from "@/lib/use-brede-instellingen";
import { leesSamMute,leesSamMuteAandacht,abonneerSamMute,zetSamMute } from "@/lib/sam-melding";
import { useApp } from "./AppProvider";
import { NotificationsBell } from "./NotificationsBell";
import {AgentTeamPopup} from "@/components/AgentTeamPopup";
import {useAssignmentAttention} from "@/lib/assignment-attention";
import { useNotificaties } from "./use-notificaties";
import { WeatherChip } from "./WeatherChip";

/**
 * Notification, undo, sync and weather. It lives in the shell so it sits at the
 * same spot on every page; the page that owns the inbox publishes the data.
 */
export function TopBar({ atelier = false, hideWeather = false }: { atelier?: boolean; hideWeather?: boolean } = {}) {
  const { topBar,desktop,account } = useApp();
  const breed=useBredeInstellingen(desktop);
  const muted=useSyncExternalStore(abonneerSamMute,leesSamMute,()=>false);
  const muteAandacht=useSyncExternalStore(abonneerSamMute,leesSamMuteAandacht,()=>false);
  const besluitWacht=useAssignmentAttention(account?.email,desktop);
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
        {account?.email&&(desktop?<SamMuteKnop muted={muted} wacht={muteAandacht} besluitWacht={besluitWacht} onToggle={()=>void zetSamMute(!muted)}/>:breed?<WebSamMuteKnop account={account.email}/>:null)}
        {atelier&&desktop&&hideWeather&&account?.email&&<AgentTeamPopup/>}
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
