import { sessionUser, unauthorized } from "@/lib/api-auth";
import { createTask, deleteTask, listTasks, rolloverTasks, updateTask } from "@/lib/tasks/store";
import type { TaskInput } from "@/lib/tasks/types";

export const dynamic = "force-dynamic";

/** Taken van de gebruiker; eerst de 05:00-dagwissel inhalen. */
export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  try {
    await rolloverTasks(user.id).catch(() => undefined);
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
    await deleteTask(user.id, id);
    return Response.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Taak verwijderen mislukt.";
    return Response.json({ error: message }, { status: 503 });
  }
}
