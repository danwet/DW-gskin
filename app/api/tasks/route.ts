import { after } from "next/server";

import { sessionUser, unauthorized } from "@/lib/api-auth";
import { createTask, deleteTask, getTask, listTasks, reorderTasks, rolloverTasks, setTaskExternal, updateTask } from "@/lib/tasks/store";
import { meldTakenWijziging } from "@/lib/realtime";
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Taken van de gebruiker; eerst de 05:00-dagwissel en de Google-sync inhalen. */
export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  try {
    const gerold = await rolloverTasks(user.id).catch(() => []);
    const lijst = await ensureDefaultList(user.id).catch(() => null);
    // De dagwissel wist de datum lokaal; maak hem ook in Google leeg, zodat de
    // taak daar niet met een oude datum blijft staan.
    for (const taak of gerold) {
      if (taak.provider === "google" && taak.externalId) {
        const listId = taak.externalListId ?? lijst?.id;
        if (listId) {
          await patchGoogleTask(user.id, listId, taak.externalId, { dueDate: null }).catch(() => undefined);
        }
      }
    }
    await syncGoogleTasks(user.id).catch(() => undefined);
    const tasks = await listTasks(user.id);
    return Response.json({ tasks });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Taken laden mislukt.";
    return Response.json({ error: message, tasks: [] }, { status: 503 });
  }
}

/**
 * Slaat de taak meteen lokaal op (dashboard update direct) en regelt Google op
 * de achtergrond. Mislukt de Google-push, dan haalt de sync het later in.
 */
export async function POST(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const body = (await request.json().catch(() => null)) as (TaskInput & { title?: string }) | null;
  if (!body?.title?.trim()) return Response.json({ error: "Geef de taak een titel." }, { status: 400 });
  const id = typeof body.id === "string" && UUID.test(body.id) ? body.id : undefined;
  try {
    const settings = await readGoogleTaskSettings(user.id);
    const viaGoogle = settings.status === "connected" && settings.provider === "google";
    const task = await createTask(user.id, {
      ...body,
      id,
      title: body.title,
      provider: viaGoogle ? "google" : "local",
    });
    if (viaGoogle) {
      after(async () => {
        const lijst = await ensureDefaultList(user.id).catch(() => null);
        if (!lijst?.id) return;
        const externalId = await createGoogleTask(user.id, lijst.id, {
          title: task.title,
          notes: task.notes,
          dueDate: task.dueDate,
        }).catch(() => null);
        if (externalId) await setTaskExternal(user.id, task.id, externalId, lijst.id).catch(() => undefined);
      });
    }
    void meldTakenWijziging();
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
        voiceVersion?: string;
      }
    | null;
  if (!body?.id) return Response.json({ error: "Onbekende taak." }, { status: 400 });
  const patch = { ...body } as Record<string, unknown>;
  delete patch.id;
  delete patch.voiceVersion;
  try {
    const bestaand = await getTask(user.id, body.id);
    if(body.voiceVersion!==undefined&&(!bestaand||bestaand.updatedAt!==body.voiceVersion))return Response.json({error:"De taak is intussen gewijzigd."},{status:409});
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
    const task = await updateTask(user.id, body.id, patch as never, body.voiceVersion);
    void meldTakenWijziging();
    return Response.json({ task });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Taak wijzigen mislukt.";
    return Response.json({ error: message }, { status: 503 });
  }
}

/** Bewaart de volgorde van "Nog te doen" na het slepen. */
export async function PUT(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const body = (await request.json().catch(() => null)) as { order?: unknown } | null;
  const order = Array.isArray(body?.order)
    ? body.order.filter((id): id is string => typeof id === "string")
    : null;
  if (!order) return Response.json({ error: "Ongeldige volgorde." }, { status: 400 });
  try {
    await reorderTasks(user.id, order);
    void meldTakenWijziging();
    return Response.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Volgorde opslaan mislukt.";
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
      if (listId) {
        const ok = await deleteGoogleTask(user.id, listId, bestaand.externalId);
        if (!ok) {
          return Response.json({ error: "Verwijderen bij Google mislukte. Probeer het opnieuw." }, { status: 502 });
        }
      }
    }
    await deleteTask(user.id, id);
    void meldTakenWijziging();
    return Response.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Taak verwijderen mislukt.";
    return Response.json({ error: message }, { status: 503 });
  }
}
