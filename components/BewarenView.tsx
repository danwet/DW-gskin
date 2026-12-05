"use client";

import { useState } from "react";
import { timeZoneOf, useInbox } from "./AgentInbox";
import { InboxCard, InboxModal } from "./InboxGrid";
import { LijstPlaceholder, MobieleLijst } from "./MobieleLijst";
import type { MailAssessment } from "@/lib/agent/types";
import { PAGINA_VAK } from "@/lib/page-layout";
import { AtelierList } from "./AtelierList";
import { useApp } from "./AppProvider";

export function BewarenView({ openId = null }: { openId?: string | null }) {
  return (
    <div className={PAGINA_VAK}>
      <BewaarLijst openId={openId} />
    </div>
  );
}

/** De lijst met maandgroepen, zodat de Focus-pagina hem ook kan tonen. */
export function BewaarLijst({ openId = null }: { openId?: string | null }) {
  const inbox = useInbox();
  const { settings } = useApp();
  const [selected, setSelected] = useState<MailAssessment | null>(null);
  const now = new Date();
  const timeZone = timeZoneOf();

  // De maand waarin de mail verstuurd is bepaalt de indeling, niet wanneer je
  // hem bewaarde: een oude mail die je vandaag opbergt hoort bij zijn eigen maand.
  const saved = inbox.items
    .filter((item) => Boolean(item.savedAt))
    .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));

  const groups: { key: string; label: string; items: MailAssessment[] }[] = [];
  for (const item of saved) {
    const date = new Date(item.receivedAt);
    const key = `${date.getFullYear()}-${date.getMonth()}`;
    const label = date.toLocaleDateString("nl-NL", { month: "long", year: "numeric" });
    const group = groups.find((g) => g.key === key);
    if (group) group.items.push(item);
    else groups.push({ key, label, items: [item] });
  }

  return (
    <>
        {inbox.notice ? (
          <div className="glass-float fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-2xl px-4 py-2.5 text-[13px] text-[var(--ink)]">
            {inbox.notice}
          </div>
        ) : null}

      {inbox.loading ? (
        <div aria-hidden="true">
          <div className="md:hidden">
            <LijstPlaceholder rijen={4} />
          </div>
          <p className="hidden text-[14px] text-[var(--muted)] md:block">Laden…</p>
        </div>
      ) : inbox.error ? (
        <p className="text-[14px] text-[var(--muted)]">{inbox.error}</p>
      ) : settings.skin === "dashboard" ? (
        /* Dashboard: dezelfde kaartlijst als Moet/Mag/Hoeft niet, verdeeld
           per maand van verzenden (meerdere kaarten per maand kan). */
        <div className="atelier-paneel-lijst">
          {saved.length === 0 ? (
            <p className="atelier-leeg-melding"><span>Nog niets bewaard.</span></p>
          ) : groups.map((group) => (
            <section key={group.key} className="atelier-maandgroep">
              <h2 className="atelier-maand">{group.label}</h2>
              <AtelierList items={group.items} empty="" toonDeadline={false} openId={openId}
                onDraft={(item) => setSelected(item)} onUpdate={inbox.updateItem} onRemove={inbox.removeItem} onTerug={inbox.herstelItem} />
            </section>
          ))}
        </div>
      ) : saved.length === 0 ? (
        <p className="text-[14px] text-[var(--muted)]">Nog niets bewaard.</p>
      ) : (
        <div className="space-y-10">
          {groups.map((group) => (
            <section key={group.key}>
              {/* De maand met een lijn die naast het label begint en tot de
                  rechterkant doorloopt; verticaal in het midden van de tekst. */}
              <div className="mb-4 flex items-center gap-3">
                <h2 className="shrink-0 text-[17px] font-semibold tracking-[-0.02em] text-[var(--ink)] capitalize">
                  {group.label}
                </h2>
                <span aria-hidden="true" className="h-px flex-1 bg-[var(--line)]" />
              </div>
              {/* Mobiel: dezelfde regels als op het dashboard; de maandindeling
                  blijft. Op grotere schermen blijven de kaarten. */}
              {/* De regels staan los op de pagina; de maandkop blijft erboven. */}
              <div className="md:hidden">
                <MobieleLijst
                  items={group.items}
                  now={now}
                  timeZone={timeZone}
                  onOpen={(item) => setSelected(item)}
                />
              </div>
              <div className="hidden gap-3 md:grid sm:grid-cols-2 lg:grid-cols-3">
                {group.items.map((item, index) => (
                  <InboxCard
                    key={item.conversationId}
                    item={item}
                    index={index}
                    now={now}
                    timeZone={timeZone}
                    onDeclare={inbox.declareInvoice}
                    onClick={() => setSelected(item)}
                    flat
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {selected ? (
        <InboxModal
          item={selected}
          now={now}
          timeZone={timeZone}
          onClose={() => setSelected(null)}
          onToggleHandled={inbox.toggleHandled}
          onDeclare={inbox.declareInvoice}
          onSnooze={inbox.snoozeItem}
          onSave={inbox.saveItem}
          onReload={inbox.reload}
          onRemove={inbox.removeItem}
          onError={inbox.setNotice}
        />
      ) : null}
    </>
  );
}
