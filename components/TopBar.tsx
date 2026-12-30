"use client";

import { useEffect,useState,useSyncExternalStore } from "react";
import {SamMuteKnop,WebSamMuteKnop} from "./SamMuteKnop";
import {useBredeInstellingen} from "@/lib/use-brede-instellingen";
import { leesSamMute,leesSamMuteAandacht,leesSamMuteAandachtSleutels,abonneerSamMute,zetSamMute } from "@/lib/sam-melding";
import { useApp } from "./AppProvider";
import { NotificationsBell } from "./NotificationsBell";
import {AgentTeamPopup} from "@/components/AgentTeamPopup";
import {useAssignmentAttention} from "@/lib/assignment-attention";
import {filterErkendeSignalen,erkendNaKlik,speakerActie,type ErkendeSignalen} from "@/lib/speaker-aandacht";
const GEEN_MELDINGSSLEUTELS:readonly string[]=[];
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
  const meldingsSleutels=useSyncExternalStore(abonneerSamMute,leesSamMuteAandachtSleutels,()=>GEEN_MELDINGSSLEUTELS);
  const besluitAandacht=useAssignmentAttention(account?.email,desktop);
  const eigenaar=account?.email?.trim().toLowerCase()??"";
  const [erkend,zetErkend]=useState<ErkendeSignalen>({owner:"",keys:[]});
  const meldingKeys=meldingsSleutels.length?meldingsSleutels.map(k=>"melding:"+k):muteAandacht?["melding:pending"]:[];
  const besluitKeys=besluitAandacht.refs.map(k=>"besluit:"+k);
  const erkendActueel=filterErkendeSignalen(erkend,eigenaar,meldingKeys,besluitKeys,besluitAandacht.available);
  useEffect(()=>{zetErkend(s=>filterErkendeSignalen(s,eigenaar, meldingKeys,besluitKeys,besluitAandacht.available));},[eigenaar,meldingsSleutels,muteAandacht,besluitAandacht.refs,besluitAandacht.available]);
  const wachtMeldingen=muteAandacht&&meldingKeys.some(k=>!erkendActueel.keys.includes(k));
  const wachtBesluit=besluitAandacht.available&&besluitKeys.some(k=>!erkendActueel.keys.includes(k));
  const klikSpeaker=()=>{
    if(speakerActie(muted,wachtMeldingen||wachtBesluit)==="erken"){
      zetErkend(s=>erkendNaKlik(s,eigenaar,[...(muteAandacht?meldingKeys:[]),...(besluitAandacht.available?besluitKeys:[])]));return;
    }
    void zetSamMute(!muted);
  };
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
        {account?.email&&(desktop?<SamMuteKnop muted={muted} wacht={wachtMeldingen} besluitWacht={wachtBesluit} onToggle={klikSpeaker}/>:breed?<WebSamMuteKnop account={account.email}/>:null)}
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
