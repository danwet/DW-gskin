import "server-only";

import { dbClient } from "../supabase/db";
import { decryptSecret, encryptSecret } from "../token-crypto";
import { refreshGoogleAccessToken } from "../google-token";
import type { TaskSettings } from "./types";
import { createTask, deleteTask, listTasks, setTaskExternal, updateTask } from "./store";
import { TASK_TIME_ZONE } from "./day";

export const TASKS_SCOPE = "https://www.googleapis.com/auth/tasks";
export const TASKS_CALLBACK_PATH = "/api/tasks/google/callback";
export const TASKS_STATE_COOKIE = "gskin_tasks_state";

export function tasksOAuthConfigured(): boolean {
  return Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);
}

export function tasksCallbackUri(origin: string): string {
  const override = process.env.TASKS_REDIRECT_URI?.trim();
  if (override) return override.replace(/\/$/, "");
  return `${origin.replace(/\/$/, "")}${TASKS_CALLBACK_PATH}`;
}

export function tasksAuthUrl(origin: string, state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.AUTH_GOOGLE_ID ?? "",
    redirect_uri: tasksCallbackUri(origin),
    response_type: "code",
    scope: `openid email ${TASKS_SCOPE}`,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export type TasksTokenExchange = { refreshToken: string | null; scopes: string[] };

export async function exchangeTasksCode(origin: string, code: string): Promise<TasksTokenExchange> {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.AUTH_GOOGLE_ID ?? "",
      client_secret: process.env.AUTH_GOOGLE_SECRET ?? "",
      code,
      grant_type: "authorization_code",
      redirect_uri: tasksCallbackUri(origin),
    }),
  });
  if (!response.ok) throw new Error(`Google token exchange mislukt (${response.status}).`);
  const data = (await response.json().catch(() => null)) as { refresh_token?: string; scope?: string } | null;
  if (!data) throw new Error("Google gaf geen bruikbaar tokenantwoord.");
  return {
    refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : null,
    scopes: typeof data.scope === "string" ? data.scope.split(" ").filter(Boolean) : [],
  };
}

export async function fetchGoogleEmail(accessToken: string): Promise<string | null> {
  const response = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) return null;
  const data = (await response.json().catch(() => null)) as { email?: string } | null;
  return data?.email ?? null;
}

type Row = {
  provider: string | null;
  provider_email: string | null;
  refresh_token_encrypted: string | null;
  default_list_id: string | null;
  default_list_name: string | null;
  status: string | null;
};

export async function saveTasksConnection(input: {
  userId: string;
  email: string;
  refreshToken: string;
}): Promise<void> {
  const supabase = await dbClient();
  const { error } = await supabase.from("dw_task_settings").upsert(
    {
      user_id: input.userId,
      provider: "google",
      provider_email: input.email,
      refresh_token_encrypted: encryptSecret(input.refreshToken),
      status: "connected",
      connected_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
  if (error) throw new Error(`Google Tasks-koppeling opslaan mislukt: ${error.message}`);
}

async function readRow(userId: string): Promise<Row | null> {
  const supabase = await dbClient();
  const { data, error } = await supabase
    .from("dw_task_settings")
    .select("provider, provider_email, refresh_token_encrypted, default_list_id, default_list_name, status")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return null;
  return (data as Row | null) ?? null;
}

export async function readTasksToken(userId: string): Promise<string | null> {
  const row = await readRow(userId);
  if (!row || row.status !== "connected" || !row.refresh_token_encrypted) return null;
  try {
    const refresh = decryptSecret(row.refresh_token_encrypted);
    const token = await refreshGoogleAccessToken(refresh);
    return token?.access_token ?? null;
  } catch {
    return null;
  }
}

export async function clearTasksConnection(userId: string): Promise<void> {
  const supabase = await dbClient();
  const { error } = await supabase
    .from("dw_task_settings")
    .upsert(
      {
        user_id: userId,
        provider: "local",
        provider_email: null,
        refresh_token_encrypted: null,
        default_list_id: null,
        default_list_name: null,
        status: "disconnected",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
  if (error) throw new Error(`Ontkoppelen mislukt: ${error.message}`);
}

export async function listTaskLists(
  userId: string,
): Promise<{ lists: { id: string; title: string }[]; error: string | null }> {
  const token = await readTasksToken(userId);
  if (!token) return { lists: [], error: "Geen geldig Google-token. Koppel Google Tasks opnieuw." };
  const response = await fetch("https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=100", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    return { lists: [], error: `${response.status} ${body.replace(/\s+/g, " ").slice(0, 200)}` };
  }
  const data = (await response.json().catch(() => null)) as { items?: { id?: string; title?: string }[] } | null;
  return {
    lists: (data?.items ?? [])
      .filter((item): item is { id: string; title?: string } => Boolean(item.id))
      .map((item) => ({ id: item.id, title: item.title ?? "Lijst" })),
    error: null,
  };
}

/** Zorgt dat er een standaardlijst is (pakt de eerste; "Mijn taken"). */
export async function ensureDefaultList(
  userId: string,
): Promise<{ id?: string; name?: string; error?: string }> {
  const settings = await readGoogleTaskSettings(userId);
  if (settings.status !== "connected" || settings.provider !== "google") return { error: "Geen Google Tasks-koppeling." };
  if (settings.defaultListId) return { id: settings.defaultListId, name: settings.defaultListName ?? "" };
  const { lists, error } = await listTaskLists(userId);
  if (!lists.length) return { error: error ?? "Geen takenlijsten gevonden." };
  await saveDefaultTaskList(userId, lists[0].id, lists[0].title).catch(() => undefined);
  return { id: lists[0].id, name: lists[0].title };
}

export async function readGoogleTaskSettings(userId: string): Promise<TaskSettings & { timeZone: string }> {
  const row = await readRow(userId);
  return {
    provider: row?.provider === "google" ? "google" : "local",
    providerEmail: row?.provider_email ?? null,
    defaultListId: row?.default_list_id ?? null,
    defaultListName: row?.default_list_name ?? null,
    status: row?.status === "connected" ? "connected" : row?.status === "needs_reconnect" ? "needs_reconnect" : "disconnected",
    timeZone: TASK_TIME_ZONE,
  };
}

export async function saveDefaultTaskList(userId: string, listId: string, listName: string): Promise<void> {
  const supabase = await dbClient();
  const { error } = await supabase
    .from("dw_task_settings")
    .upsert(
      { user_id: userId, default_list_id: listId, default_list_name: listName, updated_at: new Date().toISOString() },
      { onConflict: "user_id" },
    );
  if (error) throw new Error(`Standaardlijst opslaan mislukt: ${error.message}`);
}

// ---- Google Tasks API ----

const TASKS_API = "https://tasks.googleapis.com/tasks/v1";

async function googleFetch(userId: string, path: string, init?: RequestInit): Promise<Response | null> {
  const token = await readTasksToken(userId);
  if (!token) return null;
  return fetch(`${TASKS_API}${path}`, {
    ...init,
    headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${token}` },
  }).catch(() => null);
}

/** YYYY-MM-DD → RFC3339 op middernacht UTC, of null om de datum te wissen. */
function naarGoogleDatum(dueDate: string | null | undefined): string | null | undefined {
  if (dueDate === undefined) return undefined;
  if (!dueDate) return null;
  return `${dueDate}T00:00:00.000Z`;
}

type GoogleTask = { id: string; title?: string; notes?: string; due?: string; status?: string; updated?: string };

export async function listGoogleTasks(userId: string, listId: string): Promise<GoogleTask[] | null> {
  const uit: GoogleTask[] = [];
  let pageToken: string | undefined;
  for (let i = 0; i < 10; i += 1) {
    const qs = new URLSearchParams({ maxResults: "100", showCompleted: "true", showHidden: "true" });
    if (pageToken) qs.set("pageToken", pageToken);
    const res = await googleFetch(userId, `/lists/${encodeURIComponent(listId)}/tasks?${qs.toString()}`);
    if (!res || !res.ok) return null;
    const data = (await res.json().catch(() => null)) as { items?: (GoogleTask & { deleted?: boolean })[]; nextPageToken?: string } | null;
    for (const item of data?.items ?? []) if (item.id && item.deleted !== true) uit.push(item);
    pageToken = data?.nextPageToken ?? undefined;
    if (!pageToken) break;
  }
  return uit;
}

export async function createGoogleTask(
  userId: string,
  listId: string,
  input: { title: string; notes?: string; dueDate?: string | null },
): Promise<string | null> {
  const body: Record<string, unknown> = { title: input.title };
  if (input.notes) body.notes = input.notes;
  const due = naarGoogleDatum(input.dueDate ?? null);
  if (due) body.due = due;
  const res = await googleFetch(userId, `/lists/${encodeURIComponent(listId)}/tasks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res || !res.ok) return null;
  const data = (await res.json().catch(() => null)) as { id?: string } | null;
  return data?.id ?? null;
}

export async function patchGoogleTask(
  userId: string,
  listId: string,
  taskId: string,
  patch: { title?: string; notes?: string; dueDate?: string | null; completed?: boolean },
): Promise<boolean> {
  const body: Record<string, unknown> = {};
  if (patch.title !== undefined) body.title = patch.title;
  if (patch.notes !== undefined) body.notes = patch.notes;
  if (patch.dueDate !== undefined) body.due = naarGoogleDatum(patch.dueDate);
  if (patch.completed !== undefined) body.status = patch.completed ? "completed" : "needsAction";
  if (Object.keys(body).length === 0) return true;
  const res = await googleFetch(userId, `/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return Boolean(res && res.ok);
}

export async function deleteGoogleTask(userId: string, listId: string, taskId: string): Promise<boolean> {
  const res = await googleFetch(userId, `/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`, {
    method: "DELETE",
  });
  return Boolean(res && (res.ok || res.status === 404));
}

/**
 * Haalt de taken uit de gekoppelde Google-lijst en werkt de lokale kopie bij.
 * Het Gskin-tijdstip blijft bewaard: alleen als Google de datum wist, wissen we
 * ook het tijdstip; bij een datumverschuiving nemen we de tijd mee.
 */
export async function syncGoogleTasks(userId: string): Promise<void> {
  const settings = await readGoogleTaskSettings(userId);
  if (settings.status !== "connected" || !settings.defaultListId) return;
  const listId = settings.defaultListId;

  let local = await listTasks(userId);
  // Nog niet naar Google geschreven taken (bijv. omdat de push mislukte) alsnog
  // aanmaken, zodat "op de achtergrond" vanzelf inhalen.
  for (const taak of local) {
    if (taak.provider === "google" && !taak.externalId) {
      const externalId = await createGoogleTask(userId, listId, {
        title: taak.title,
        notes: taak.notes,
        dueDate: taak.dueDate,
      }).catch(() => null);
      if (externalId) await setTaskExternal(userId, taak.id, externalId, listId).catch(() => undefined);
    }
  }
  local = await listTasks(userId);

  const remote = await listGoogleTasks(userId, listId);
  if (!remote) return;
  const byExternal = new Map(local.filter((task) => task.externalId).map((task) => [task.externalId as string, task]));
  const remoteIds = new Set(remote.map((task) => task.id));

  for (const item of remote) {
    const bestaand = byExternal.get(item.id);
    const googleDatum = item.due ? item.due.slice(0, 10) : null;
    const googleKlaar = item.status === "completed";

    if (!bestaand) {
      await createTask(userId, {
        title: item.title?.trim() || "(zonder titel)",
        notes: item.notes ?? "",
        dueDate: googleDatum,
        dueTime: null,
        listId: settings.defaultListId,
        listName: settings.defaultListName ?? "",
        provider: "google",
        externalId: item.id,
        externalListId: settings.defaultListId,
      }).catch(() => undefined);
      continue;
    }

    // Een recentere lokale wijziging (of afvinking) wint van een oudere respons.
    const lokaalTijd = Date.parse(bestaand.updatedAt) || 0;
    const remoteTijd = Date.parse(item.updated ?? "") || 0;
    if (lokaalTijd > remoteTijd + 1000) continue;

    let dueDate = bestaand.dueDate;
    let dueTime = bestaand.dueTime;
    if (googleDatum === null) {
      dueDate = null;
      dueTime = null;
    } else {
      dueDate = googleDatum;
    }

    await updateTask(userId, bestaand.id, {
      title: item.title?.trim() || bestaand.title,
      notes: item.notes ?? bestaand.notes,
      dueDate,
      dueTime,
      completed: googleKlaar,
    }).catch(() => undefined);
  }

  // Lokaal verwijderde Google-taken (extern weggehaald) ook hier opruimen.
  for (const task of local) {
    if (
      task.provider === "google" &&
      task.externalId &&
      task.externalListId === settings.defaultListId &&
      !remoteIds.has(task.externalId)
    ) {
      await deleteTask(userId, task.id).catch(() => undefined);
    }
  }
}
