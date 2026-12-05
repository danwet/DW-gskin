"use client";

import { useRouter } from "next/navigation";
import { useApp } from "./AppProvider";
import { NotificationsBell } from "./NotificationsBell";
import { useNotificaties } from "./use-notificaties";
import { WeatherChip } from "./WeatherChip";

/**
 * Notification, undo, sync and weather. It lives in the shell so it sits at the
 * same spot on every page; the page that owns the inbox publishes the data.
 */
export function TopBar({ atelier = false }: { atelier?: boolean } = {}) {
  const { topBar } = useApp();
  const router = useRouter();
  // Op schermen zonder inbox (zoals Uploaden) haalt de bel zelf de berichten op,
  // zodat de knop overal hetzelfde werkt.
  const eigen = useNotificaties(!topBar);
  const undoable = Boolean(topBar?.undoable);

  return (
    <div data-topbar-rij className="flex items-center gap-3 md:gap-5">
      {/* Eén glas-eiland met het belletje; undo en sync zitten er niet meer in.
          Geen padding hier: de belknop zelf vult het eiland, zodat het hele
          zichtbare vlak klikbaar is. */}
      <div className={atelier ? "flex items-center" : "glas-balk mx-auto flex items-center rounded-full"}>
        <NotificationsBell
          items={topBar ? topBar.missedItems : eigen.gemist}
          newItems={topBar ? topBar.newItems : eigen.nieuw}
          ongelezenIds={topBar ? topBar.ongelezenIds : eigen.nieuw.map((item) => item.conversationId)}
          recent={topBar ? topBar.recent : []}
          onToggleHandled={
            topBar
              ? topBar.onToggleHandled
              : (item) => {
                  void fetch("/api/inbox", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ conversationId: item.conversationId, handled: true }),
                  }).then(() => eigen.laad());
                }
          }
          onDeclare={
            topBar
              ? topBar.onDeclare
              : (item, declaration) => {
                  void fetch("/api/inbox", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ conversationId: item.conversationId, declaration }),
                  }).then(() => eigen.laad());
                }
          }
          onOpenNewItem={
            topBar
              ? topBar.onOpenNewItem
              : (item) => {
                  eigen.markeerGelezen(item.conversationId);
                  router.push("/");
                }
          }
          onMarkAllNewRead={topBar ? topBar.onMarkAllNewRead : eigen.markeerAllesGelezen}
          onRemoveItem={
            topBar
              ? topBar.onRemoveItem
              : (conversationId) => {
                  void fetch("/api/gmail/action", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ conversationId, action: "trash" }),
                  }).then(() => eigen.laad());
                }
          }
          onReloadInbox={topBar ? topBar.onReloadInbox : () => void eigen.laad()}
          onInboxError={() => undefined}
        />
      </div>

      {/* Op een telefoon is er naast het eiland geen ruimte voor het weer. */}
      <div className="hidden sm:block">
        <WeatherChip atelier={atelier} />
      </div>
    </div>
  );
}
