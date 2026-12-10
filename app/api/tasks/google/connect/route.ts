import { randomBytes } from "crypto";
import { cookies } from "next/headers";

import { sessionUser, unauthorized } from "@/lib/api-auth";
import { TASKS_STATE_COOKIE, tasksAuthUrl, tasksOAuthConfigured } from "@/lib/tasks/google";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const origin = new URL(request.url).origin;
  if (!tasksOAuthConfigured()) {
    return Response.redirect(new URL("/?taken=not_configured", origin), 303);
  }
  const state = randomBytes(16).toString("base64url");
  const jar = await cookies();
  jar.set(TASKS_STATE_COOKIE, `${user.id}:${state}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: origin.startsWith("https://"),
    path: "/",
    maxAge: 600,
  });
  return Response.redirect(tasksAuthUrl(origin, state), 303);
}
