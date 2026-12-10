import { sessionUser, unauthorized } from "@/lib/api-auth";
import { clearTasksConnection } from "@/lib/tasks/google";

export const dynamic = "force-dynamic";

export async function POST() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  try {
    await clearTasksConnection(user.id);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Ontkoppelen mislukt." }, { status: 503 });
  }
}
