import { sessionUser, unauthorized } from "@/lib/api-auth";
import { runMailAgent } from "@/lib/agent/pipeline";
import { readAgentRunStatus } from "@/lib/agent/store";
import { meldInboxWijziging } from "@/lib/realtime";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Triage bij het openen van de app. De cron draait nu elke 15 minuten; dit
 * vult de gaten op wanneer je de app opent. Om CPU te sparen draait er hooguit
 * één triage per paar minuten — de agent is incrementeel, dus zonder nieuwe
 * mail kost een run vrijwel niets.
 */
const MIN_INTERVAL_MS = 5 * 60 * 1000;

export async function POST() {
  const user = await sessionUser();
  if (!user) return unauthorized();

  try {
    const status = await readAgentRunStatus().catch(() => null);
    const laatste = Date.parse(status?.lastRunAt ?? "") || 0;
    if (Date.now() - laatste < MIN_INTERVAL_MS) {
      return Response.json({ ok: true, skipped: true, reason: "recent" });
    }
    const result = await runMailAgent();
    // Andere apparaten laten verversen na de triage bij het openen.
    if (result.changed || (result.processed ?? 0) > 0) void meldInboxWijziging();
    return Response.json({
      ok: result.ok,
      processed: result.processed,
      skipped: result.skipped ?? 0,
      note: result.note ?? null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Triage mislukt.";
    return Response.json({ error: message }, { status: 503 });
  }
}
