import "server-only";

import { dbClient } from "../supabase/db";
import { decryptSecret, encryptSecret } from "../token-crypto";
import { refreshGoogleAccessToken } from "../google-token";
import type { TaskSettings } from "./types";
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

export async function listTaskLists(userId: string): Promise<{ id: string; title: string }[]> {
  const token = await readTasksToken(userId);
  if (!token) return [];
  const response = await fetch("https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=100", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) return [];
  const data = (await response.json().catch(() => null)) as { items?: { id?: string; title?: string }[] } | null;
  return (data?.items ?? [])
    .filter((item): item is { id: string; title?: string } => Boolean(item.id))
    .map((item) => ({ id: item.id, title: item.title ?? "Lijst" }));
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
