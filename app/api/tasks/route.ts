import { sessionUser, unauthorized } from "@/lib/api-auth";
import { createTask, deleteTask, getTask, listTasks, rolloverTasks, updateTask } from "@/lib/tasks/store";
import {
  createGoogleTask,
  deleteGoogleTask,
  ensureDefaultList,
  patchGoogleTask,
  readGoogleTaskSettings,
  syncGoogleTasks,
} from "@/lib/tasks/google";
import type { TaskInput } from "@/lib/tasks/types";

export const dynamic = "force-dynamic";

/** Taken van de gebruiker; eerst de 05:00-dagwissel en de Google-sync inhalen. */
export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  try {
    await rolloverTasks(user.id).catch(() => undefined);
    await ensureDefaultList(user.id).catch(() => null);
    await syncGoogleTasks(user.id).catch(() => undefined);
    const tasks = await listTasks(user.id);
    return Response.json({ tasks });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Taken laden mislukt.";
    return Response.json({ error: message, tasks: [] }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const body = (await request.json().catch(() => null)) as (TaskInput & { title?: string }) | null;
  if (!body?.title?.trim()) return Response.json({ error: "Geef de taak een titel." }, { status: 400 });
  try {
    const settings = await readGoogleTaskSettings(user.id);
    if (settings.status === "connected" && settings.provider === "google") {
      const lijst = await ensureDefaultList(user.id);
      if (!lijst.id) {
        return Response.json(
          { error: `Kan de Google Tasks-lijst niet ophalen${lijst.error ? `: ${lijst.error}` : "."}` },
          { status: 502 },
        );
      }
      const externalId = await createGoogleTask(user.id, lijst.id, {
        title: body.title.trim(),
        notes: body.notes ?? "",
        dueDate: body.dueDate ?? null,
      });
      if (!externalId) {
        return Response.json({ error: "Naar Google Tasks schrijven mislukte. Probeer het opnieuw." }, { status: 502 });
      }
      const task = await createTask(user.id, {
        ...body,
        title: body.title,
        provider: "google",
        externalId,
        externalListId: lijst.id,
        listId: lijst.id,
        listName: lijst.name,
      });
      return Response.json({ task });
    }
    const task = await createTask(user.id, { ...body, title: body.title });
    return Response.json({ task });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Taak opslaan mislukt.";
    return Response.json({ error: message }, { status: 503 });
  }
}

export async function PATCH(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const body = (await request.json().catch(() => null)) as
    | {
        id?: string;
        title?: string;
        notes?: string;
        dueDate?: string | null;
        dueTime?: string | null;
        listId?: string;
        listName?: string;
        completed?: boolean;
      }
    | null;
  if (!body?.id) return Response.json({ error: "Onbekende taak." }, { status: 400 });
  const patch = { ...body } as Record<string, unknown>;
  delete patch.id;
  try {
    const bestaand = await getTask(user.id, body.id);
    if (bestaand?.provider === "google" && bestaand.externalId) {
      const settings = await readGoogleTaskSettings(user.id);
      const listId = bestaand.externalListId ?? settings.defaultListId;
      if (listId) {
        const ok = await patchGoogleTask(user.id, listId, bestaand.externalId, {
          title: body.title,
          notes: body.notes,
          dueDate: body.dueDate,
          completed: body.completed,
        });
        if (!ok) {
          return Response.json({ error: "Google Tasks bijwerken mislukte. Probeer het opnieuw." }, { status: 502 });
        }
      }
    }
    const task = await updateTask(user.id, body.id, patch as never);
    return Response.json({ task });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Taak wijzigen mislukt.";
    return Response.json({ error: message }, { status: 503 });
  }
}

export async function DELETE(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return Response.json({ error: "Onbekende taak." }, { status: 400 });
  try {
    const bestaand = await getTask(user.id, id);
    if (bestaand?.provider === "google" && bestaand.externalId) {
      const settings = await readGoogleTaskSettings(user.id);
      const listId = bestaand.externalListId ?? settings.defaultListId;
      if (listId) await deleteGoogleTask(user.id, listId, bestaand.externalId);
    }
    await deleteTask(user.id, id);
    return Response.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Taak verwijderen mislukt.";
    return Response.json({ error: message }, { status: 503 });
  }
}
