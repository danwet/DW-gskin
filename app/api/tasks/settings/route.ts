import { sessionUser, unauthorized } from "@/lib/api-auth";
import { listTaskLists, readGoogleTaskSettings, saveDefaultTaskList } from "@/lib/tasks/google";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  try {
    const settings = await readGoogleTaskSettings(user.id);
    let lists: { id: string; title: string }[] = [];
    let listsError: string | null = null;
    if (settings.status === "connected") {
      const uitkomst = await listTaskLists(user.id);
      lists = uitkomst.lists;
      listsError = uitkomst.error;
    }
    // Nog geen standaardlijst gekozen? Neem de eerste (meestal "Mijn taken"),
    // zodat wegschrijven meteen werkt na het koppelen.
    if (settings.status === "connected" && lists.length > 0 && !settings.defaultListId) {
      await saveDefaultTaskList(user.id, lists[0].id, lists[0].title).catch(() => undefined);
      settings.defaultListId = lists[0].id;
      settings.defaultListName = lists[0].title;
    }
    return Response.json({ settings, lists, listsError });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Instellingen laden mislukt." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const body = (await request.json().catch(() => null)) as { listId?: string; listName?: string } | null;
  if (!body?.listId) return Response.json({ error: "Onbekende lijst." }, { status: 400 });
  try {
    await saveDefaultTaskList(user.id, body.listId, body.listName ?? "");
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Opslaan mislukt." }, { status: 503 });
  }
}
