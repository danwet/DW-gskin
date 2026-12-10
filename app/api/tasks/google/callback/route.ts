import { cookies } from "next/headers";

import { sessionUser, unauthorized } from "@/lib/api-auth";
import { refreshGoogleAccessToken } from "@/lib/google-token";
import {
  TASKS_STATE_COOKIE,
  exchangeTasksCode,
  fetchGoogleEmail,
  saveTasksConnection,
  tasksOAuthConfigured,
} from "@/lib/tasks/google";

export const dynamic = "force-dynamic";

function back(origin: string, status: string) {
  const url = new URL("/", origin);
  url.searchParams.set("taken", status);
  return Response.redirect(url, 303);
}

export async function GET(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const url = new URL(request.url);
  const origin = url.origin;
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const denied = url.searchParams.get("error");

  const jar = await cookies();
  const stored = jar.get(TASKS_STATE_COOKIE)?.value ?? "";
  jar.delete(TASKS_STATE_COOKIE);

  if (denied) return back(origin, "denied");
  if (!code || !state) return back(origin, "state_error");
  if (stored !== `${user.id}:${state}`) return back(origin, "state_error");
  if (!tasksOAuthConfigured()) return back(origin, "not_configured");

  let tokens: Awaited<ReturnType<typeof exchangeTasksCode>>;
  try {
    tokens = await exchangeTasksCode(origin, code);
  } catch {
    return back(origin, "exchange_error");
  }
  if (!tokens.refreshToken) return back(origin, "no_refresh_token");

  const access = await refreshGoogleAccessToken(tokens.refreshToken);
  const email = access ? await fetchGoogleEmail(access.access_token) : null;
  if (!email) return back(origin, "profile_error");

  try {
    await saveTasksConnection({ userId: user.id, email, refreshToken: tokens.refreshToken });
  } catch {
    return back(origin, "save_error");
  }
  return back(origin, "connected");
}
