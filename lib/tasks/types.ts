export type TaskProvider = "local" | "google";

export type Task = {
  id: string;
  title: string;
  notes: string;
  listId: string;
  listName: string;
  /** Lokale kalenderdatum (YYYY-MM-DD), of null als de taak niet gedateerd is. */
  dueDate: string | null;
  /** Lokaal tijdstip (HH:MM), of null. Google kent geen tijd; die bewaren we hier. */
  dueTime: string | null;
  timeZone: string;
  completed: boolean;
  completedAt: string | null;
  provider: TaskProvider;
  externalId: string | null;
  externalListId: string | null;
  createdAt: string;
  updatedAt: string;
  /** Handmatige volgorde in "Nog te doen" (kleiner = hoger). null = nog niet gesleept. */
  sortOrder: number | null;
};

export type TaskInput = {
  /** Optionele client-id, zodat de UI optimistisch kan tonen. */
  id?: string;
  title: string;
  notes?: string;
  listId?: string;
  listName?: string;
  dueDate?: string | null;
  dueTime?: string | null;
  timeZone?: string;
  provider?: TaskProvider;
  externalId?: string | null;
  externalListId?: string | null;
};

export type TaskSettings = {
  provider: TaskProvider;
  providerEmail: string | null;
  defaultListId: string | null;
  defaultListName: string | null;
  status: "disconnected" | "connected" | "needs_reconnect";
};
