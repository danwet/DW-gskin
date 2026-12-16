import "server-only";

import { buildAssessment, groupByConversation } from "./build";
import { classifyConversation } from "./classify";
import { loadAgentConfig, type AgentConfig, type ProviderId } from "./config";
import { fetchInboxMessages, gmailConfigured, resolveMailSource, storedGmailConnection } from "./mail-source";
import { hasGmailConnection, readActiveGmailConnection } from "../gmail/connection";
import { markAgentRunStarted, readAssessments, readMeta, recordRun, setOrderKeys, upsertAssessments } from "./store";
import { linkOrders } from "./order-link";
import type { InboundMessage, MailAssessment } from "./types";
import { syncStep } from "../gmail/sync";

export type RunResult = {
  ok: boolean;
  source: "gmail" | "fixtures";
  model: string;
  processed: number;
  messagesSeen: number;
  conversations: number;
  skipped?: number;
  archived?: number;
  changed?: boolean;
  errors: string[];
  note?: string;
};

function activeProvider(config?: AgentConfig): { provider: ProviderId; apiKey?: string; model?: string } {
  const provider = config?.defaultProvider ?? "openai";
  const providerConfig = config?.providers?.[provider];
  return {
    provider,
    apiKey: providerConfig?.apiKey || undefined,
    model: providerConfig?.model || undefined,
  };
}

function modelLabelFor(provider: ProviderId, model?: string): string {
  return model?.trim() || provider;
}

export async function runMailAgent(now = new Date(), options?: { force?: boolean }): Promise<RunResult> {
  // Stamp the run the moment it starts: a long run otherwise reports the time
  // it finished, which is not when the schedule fired.
  const startedAt = now.toISOString();
  await markAgentRunStarted(startedAt).catch(() => null);
  const config = await loadAgentConfig();
  const connection = await storedGmailConnection();
  const source = resolveMailSource(config, Boolean(connection) || gmailConfigured(config));

  if (source === "gmail") {
    const { provider, apiKey, model } = activeProvider(config);
    const useModel = Boolean(apiKey);
    const label = useModel ? modelLabelFor(provider, model) : "rule";

    if (!connection) {
      const reason = await connectionProblem();

      // A local dev server shares this database but not the key, so its failed
      // runs would otherwise pollute the production history.
      if (process.env.VERCEL !== "1" && /ontsleuteld|niet worden gelezen/i.test(reason)) {
        return {
          ok: false,
          source,
          model: label,
          processed: 0,
          messagesSeen: 0,
          conversations: 0,
          errors: [reason],
          note: "Lokale omgeving: de Gmail-toegang is hier niet te ontsleutelen. Niets opgeslagen.",
        };
      }

      async function connectionProblem(): Promise<string> {
        const state = await readActiveGmailConnection().catch(() => null);
        if (!state || state.ok) {
          return "De Gmail-koppeling kon tijdelijk niet worden gelezen. Probeer het zo nog eens.";
        }
        if (state.reason === "no-row") {
          const linked = await hasGmailConnection().catch(() => false);
          return linked
            ? "De koppeling staat op 'opnieuw koppelen'. Koppel Gmail opnieuw bij Instellingen → Verbindingen."
            : "Gmail is niet gekoppeld.";
        }
        if (state.reason === "decrypt-error") {
          return "De opgeslagen Gmail-toegang kon niet worden ontsleuteld. Koppel Gmail opnieuw bij Instellingen → Verbindingen.";
        }
        return `De Gmail-koppeling kon niet worden gelezen (${state.detail ?? "onbekende fout"}). Probeer het zo nog eens.`;
      }
      await recordRun(
        {
          lastRunAt: now.toISOString(),
          lastError: reason,
          source,
          model: useModel ? provider : "rule",
        },
        {
          at: now.toISOString(),
          ok: false,
          source,
          model: useModel ? provider : "rule",
          conversations: 0,
          messages: 0,
          error: reason,
        },
      );
      return {
        ok: false,
        source,
        model: label,
        processed: 0,
        messagesSeen: 0,
        conversations: 0,
        errors: [reason],
        note: "Koppel Gmail opnieuw in Instellingen → Verbindingen.",
      };
    }

    const step = await syncStep(connection.userId, connection.refreshToken, connection.email);

  // Tie carrier mails to the order they belong to, so one trail spans them all.
  // Alleen bij echte wijzigingen; een idle cron-run hoeft de state niet extra te lezen.
  if (step.imported > 0 || step.triaged > 0 || step.removed > 0 || step.autoArchived > 0) {
    try {
      const items = await readAssessments();
      const keys = await linkOrders(items);
      await setOrderKeys(keys);
    } catch {
      // Linking is a convenience; a failure must not fail the run.
    }
  }
    // Per ronde, niet de opgetelde stand: anders leest de log elke ronde
    // hetzelfde aantal en lijkt het werk zich te herhalen.
    await recordRun(
      {
        lastRunAt: now.toISOString(),
        lastSuccessfulRunAt: step.ok ? now.toISOString() : undefined,
        lastError: step.ok ? null : step.error ?? "Synchronisatie mislukt.",
        source,
        model: useModel ? provider : "rule",
        conversationsProcessed: step.triaged,
        messagesSeen: step.imported,
      },
      {
        at: now.toISOString(),
        ok: step.ok,
        source,
        model: useModel ? provider : "rule",
        conversations: step.triaged,
        skipped: step.progress.pending ?? 0,
        messages: step.imported,
        error: step.ok ? null : step.error ?? "Synchronisatie mislukt.",
      },
    );
    return {
      ok: step.ok,
      source,
      model: label,
      processed: step.triaged,
      messagesSeen: step.progress.imported,
      conversations: step.progress.threadsImported,
      archived: step.autoArchived,
      changed: step.imported > 0 || step.triaged > 0 || step.removed > 0 || step.autoArchived > 0,
      errors: step.error ? [step.error] : [],
    };
  }

  const fetchResult = await fetchInboxMessages(config);
  if (!fetchResult.ok) {
    const { provider, apiKey, model } = activeProvider(config);
    const useModel = Boolean(apiKey);
    const label = useModel ? modelLabelFor(provider, model) : "rule";
    await recordRun(
      {
        lastRunAt: now.toISOString(),
        lastError: fetchResult.reason,
        source,
        model: useModel ? provider : "rule",
      },
      {
        at: now.toISOString(),
        ok: false,
        source,
        model: useModel ? provider : "rule",
        conversations: 0,
        messages: 0,
        error: fetchResult.reason,
      },
    );
    return {
      ok: false,
      source,
      model: label,
      processed: 0,
      messagesSeen: 0,
      conversations: 0,
      errors: [fetchResult.reason],
      note: "Mailbox read failed; previous assessments were preserved.",
    };
  }
  return runMailAgentOnMessages(fetchResult.messages, source, now, config, options);
}

/** Classification + storage, separated so the harness can inject a message set. */
export async function runMailAgentOnMessages(
  messages: InboundMessage[],
  source: "gmail" | "fixtures",
  now = new Date(),
  config?: AgentConfig,
  options?: { force?: boolean },
): Promise<RunResult> {
  const { provider, apiKey, model } = activeProvider(config);
  const useModel = Boolean(apiKey);
  const label = useModel ? modelLabelFor(provider, model) : "rule";
  const meta = await readMeta();

  if (messages.length === 0) {
    await recordRun(
      {
        lastRunAt: now.toISOString(),
        lastSuccessfulRunAt: now.toISOString(),
        lastError: null,
        source,
        model: useModel ? provider : "rule",
        conversationsProcessed: 0,
        messagesSeen: 0,
      },
      {
        at: now.toISOString(),
        ok: true,
        source,
        model: useModel ? provider : "rule",
        conversations: 0,
        messages: 0,
        error: null,
      },
    );
    return { ok: true, source, model: label, processed: 0, messagesSeen: 0, conversations: 0, errors: [] };
  }

  const grouped = groupByConversation(messages);
  const existingById = new Map((await readAssessments()).map((item) => [item.conversationId, item]));
  const updates: MailAssessment[] = [];
  const errors: string[] = [];
  let skipped = 0;

  for (const [conversationId, conversation] of grouped) {
    const latest = conversation[conversation.length - 1];
    const current = existingById.get(conversationId);

    // Only new mail, or a new message inside an existing thread, needs the model.
    // A conversation that was already assessed on its latest message is left as is.
    if (!options?.force && current && current.sourceMessageId === latest.id) {
      skipped += 1;
      continue;
    }

    try {
      const draft = await classifyConversation(conversation, { provider, apiKey, model });
      updates.push(buildAssessment(conversation, draft, now, source));
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "unknown classification error");
    }
  }

  if (updates.length > 0) {
    await upsertAssessments(updates);
  }

  // Phase 1 is read-only: never archive, label or modify anything in Gmail.
  const archived = 0;

  const success = errors.length === 0;
  await recordRun(
    {
      lastRunAt: now.toISOString(),
      lastSuccessfulRunAt: success ? now.toISOString() : meta.lastSuccessfulRunAt,
      lastError: success ? null : `Model failed for ${errors.length} conversation(s)`,
      source,
      model: useModel ? provider : "rule",
      conversationsProcessed: grouped.size,
      messagesSeen: messages.length,
    },
    {
      at: now.toISOString(),
      ok: success,
      source,
      model: useModel ? provider : "rule",
      conversations: grouped.size,
      skipped,
      messages: messages.length,
      archived,
      error: success ? null : `Model mislukt voor ${errors.length} gesprek(ken)`,
    },
  );

  return {
    ok: success,
    source,
    model: label,
    processed: updates.length,
    messagesSeen: messages.length,
    conversations: grouped.size,
    skipped,
    archived,
    errors,
  };
}
