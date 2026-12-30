import "server-only";

import { dbClient } from "../supabase/db";
import { dashboardDate, TASK_TIME_ZONE } from "./day";
import type { Task, TaskInput, TaskSettings } from "./types";

type Row = {
  id: string;
  user_id: string;
  title: string;
  notes: string | null;
  list_id: string | null;
  list_name: string | null;
  due_date: string | null;
  due_time: string | null;
  time_zone: string | null;
  completed: boolean;
  completed_at: string | null;
  provider: string | null;
  external_id: string | null;
  external_list_id: string | null;
  created_at: string;
  updated_at: string;
  sort_order: number | null;
};

const missing = (error: { message?: string; code?: string } | null) =>
  Boolean(error && (/does not exist|schema cache|PGRST205|42P01/i.test(`${error.message ?? ""}`) || error.code === "42P01"));

function toTask(row: Row): Task {
  return {
    id: row.id,
    title: row.title,
    notes: row.notes ?? "",
    listId: row.list_id ?? "local",
    listName: row.list_name ?? "Mijn taken",
    dueDate: row.due_date ?? null,
    dueTime: row.due_time ?? null,
    timeZone: row.time_zone ?? TASK_TIME_ZONE,
    completed: Boolean(row.completed),
    completedAt: row.completed_at ?? null,
    provider: row.provider === "google" ? "google" : "local",
    externalId: row.external_id ?? null,
    externalListId: row.external_list_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    sortOrder: row.sort_order ?? null,
  };
}

const SCHEMA_HINT = "De taken-tabel ontbreekt nog. Draai supabase/migrate-tasks.sql in Supabase.";

export async function listTasks(userId: string): Promise<Task[]> {
  const supabase = await dbClient();
  const { data, error } = await supabase
    .from("dw_tasks")
    .select("*")
    .eq("user_id", userId)
    .order("due_date", { ascending: true, nullsFirst: false })
    .order("due_time", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true });
  if (error) throw new Error(missing(error) ? SCHEMA_HINT : `Taken laden mislukt: ${error.message}`);
  return ((data ?? []) as Row[]).map(toTask);
}

export async function createTask(userId: string, input: TaskInput): Promise<Task> {
  const supabase = await dbClient();
  const { data, error } = await supabase
    .from("dw_tasks")
    .insert({
      user_id: userId,
      ...(input.id ? { id: input.id } : {}),
      title: input.title.trim(),
      notes: input.notes ?? "",
      list_id: input.listId ?? "local",
      list_name: input.listName ?? "Mijn taken",
      due_date: input.dueDate ?? null,
      due_time: input.dueTime ?? null,
      time_zone: input.timeZone ?? TASK_TIME_ZONE,
      provider: input.provider ?? "local",
      external_id: input.externalId ?? null,
      external_list_id: input.externalListId ?? null,
    })
    .select("*")
    .single();
  if (error) throw new Error(missing(error) ? SCHEMA_HINT : `Taak opslaan mislukt: ${error.message}`);
  return toTask(data as Row);
}

export async function getTask(userId: string, id: string): Promise<Task | null> {
  const supabase = await dbClient();
  const { data, error } = await supabase.from("dw_tasks").select("*").eq("user_id", userId).eq("id", id).maybeSingle();
  if (error) throw new Error(missing(error) ? SCHEMA_HINT : `Taak laden mislukt: ${error.message}`);
  return data ? toTask(data as Row) : null;
}

export async function updateTask(
  userId: string,
  id: string,
  patch: Partial<Pick<Task, "title" | "notes" | "listId" | "listName" | "dueDate" | "dueTime" | "timeZone" | "completed" | "sortOrder">>,
  expectedVersion?: string,
): Promise<Task> {
  const supabase = await dbClient();
  const rij: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.title !== undefined) rij.title = patch.title.trim();
  if (patch.notes !== undefined) rij.notes = patch.notes;
  if (patch.listId !== undefined) rij.list_id = patch.listId;
  if (patch.listName !== undefined) rij.list_name = patch.listName;
  if (patch.dueDate !== undefined) rij.due_date = patch.dueDate;
  if (patch.dueTime !== undefined) rij.due_time = patch.dueTime;
  if (patch.timeZone !== undefined) rij.time_zone = patch.timeZone;
  if (patch.completed !== undefined) {
    rij.completed = patch.completed;
    rij.completed_at = patch.completed ? new Date().toISOString() : null;
  }
  if (patch.sortOrder !== undefined) rij.sort_order = patch.sortOrder;
  let query = supabase.from("dw_tasks").update(rij).eq("user_id", userId).eq("id", id);
  if(expectedVersion)query=query.eq("updated_at",expectedVersion);
  const { data, error } = await query.select("*").single();
  if (error) throw new Error(missing(error) ? SCHEMA_HINT : `Taak wijzigen mislukt: ${error.message}`);
  return toTask(data as Row);
}

export async function deleteTask(userId: string, id: string): Promise<void> {
  const supabase = await dbClient();
  const { error } = await supabase.from("dw_tasks").delete().eq("user_id", userId).eq("id", id);
  if (error) throw new Error(missing(error) ? SCHEMA_HINT : `Taak verwijderen mislukt: ${error.message}`);
}

/** Bewaart de handmatige volgorde: sort_order = positie in de lijst. */
export async function reorderTasks(userId: string, ids: string[]): Promise<void> {
  const supabase = await dbClient();
  const resultaten = await Promise.all(
    ids.map((id, index) =>
      supabase
        .from("dw_tasks")
        .update({ sort_order: index, updated_at: new Date().toISOString() })
        .eq("user_id", userId)
        .eq("id", id),
    ),
  );
  const fout = resultaten.find((rij) => rij.error)?.error;
  if (fout) throw new Error(missing(fout) ? SCHEMA_HINT : `Volgorde opslaan mislukt: ${fout.message}`);
}

/**
 * De dagwissel om 05:00: openstaande taken waarvan de geplande dag voorbij is,
 * vallen terug naar de gewone lijst. Datum en tijd wissen we; identiteit, titel,
 * notities en status blijven. Geldt ook voor taken met alleen een datum (geen
 * tijd), zodat ze onder "Nog te doen" blijven staan tot je ze afvinkt of
 * verwijdert; ze krijgen sort_order -1 en komen daardoor bovenaan "Nog te
 * doen" te staan. Geeft de omgezette taken terug, zodat de caller de datum
 * ook in Google kan leegmaken.
 */
export async function rolloverTasks(userId: string, now = new Date()): Promise<Task[]> {
  const vandaag = dashboardDate(now);
  const supabase = await dbClient();
  const { data, error } = await supabase
    .from("dw_tasks")
    .select("*")
    .eq("user_id", userId)
    .eq("completed", false)
    .not("due_date", "is", null)
    .lt("due_date", vandaag);
  if (error) {
    if (!missing(error)) throw new Error(`Dagwissel mislukt: ${error.message}`);
    return [];
  }
  const rijen = (data ?? []) as Row[];
  if (!rijen.length) return [];
  // Omgezette taken komen bovenaan "Nog te doen": sort_order -1 sorteert vóór
  // de handmatige posities (0, 1, 2, ...) van de bestaande lijsttaken.
  const { error: updateError } = await supabase
    .from("dw_tasks")
    .update({ due_date: null, due_time: null, sort_order: -1, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .in(
      "id",
      rijen.map((rij) => rij.id),
    );
  if (updateError && !missing(updateError)) throw new Error(`Dagwissel mislukt: ${updateError.message}`);
  return rijen.map(toTask);
}

export async function readTaskSettings(userId: string): Promise<TaskSettings> {
  const supabase = await dbClient();
  const { data, error } = await supabase
    .from("dw_task_settings")
    .select("provider, provider_email, default_list_id, default_list_name, status")
    .eq("user_id", userId)
    .maybeSingle();
  if (error && !missing(error)) throw new Error(`To-do-instellingen laden mislukt: ${error.message}`);
  const row = data as
    | { provider?: string; provider_email?: string | null; default_list_id?: string | null; default_list_name?: string | null; status?: string }
    | null;
  return {
    provider: row?.provider === "google" ? "google" : "local",
    providerEmail: row?.provider_email ?? null,
    defaultListId: row?.default_list_id ?? null,
    defaultListName: row?.default_list_name ?? null,
    status: row?.status === "connected" ? "connected" : row?.status === "needs_reconnect" ? "needs_reconnect" : "disconnected",
  };
}

export async function writeTaskSettings(userId: string, patch: Partial<TaskSettings>): Promise<void> {
  const supabase = await dbClient();
  const rij: Record<string, unknown> = { user_id: userId, updated_at: new Date().toISOString() };
  if (patch.provider !== undefined) rij.provider = patch.provider;
  if (patch.providerEmail !== undefined) rij.provider_email = patch.providerEmail;
  if (patch.defaultListId !== undefined) rij.default_list_id = patch.defaultListId;
  if (patch.defaultListName !== undefined) rij.default_list_name = patch.defaultListName;
  if (patch.status !== undefined) rij.status = patch.status;
  const { error } = await supabase.from("dw_task_settings").upsert(rij, { onConflict: "user_id" });
  if (error) throw new Error(missing(error) ? SCHEMA_HINT : `To-do-instellingen opslaan mislukt: ${error.message}`);
}

export async function setTaskExternal(
  userId: string,
  id: string,
  externalId: string,
  externalListId: string,
): Promise<void> {
  const supabase = await dbClient();
  const { error } = await supabase
    .from("dw_tasks")
    .update({ external_id: externalId, external_list_id: externalListId, provider: "google", updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("id", id);
  if (error && !missing(error)) throw new Error(`Koppeling aan Google-taak mislukt: ${error.message}`);
}
