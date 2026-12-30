import type { NotitieFont } from "./notitie-fonts";
import type { AfvalBakId } from "./afvalkalender";

import type { InvoiceData } from "./epc";

export type RawMessage = {
  id: string;
  from: string;
  fromEmail: string;
  subject: string;
  snippet: string;
  body?: string;
  receivedAt: string;
  attachmentUrl?: string;
  attachmentName?: string;
};

export type CalendarEvent = {
  id: string;
  hour: number;
  minute: number;
  title: string;
  detail: string;
  tone: "blue" | "green" | "orange" | "purple";
  color?: string;
  localHold?: boolean;
  /** Everything the appointment dialog needs to edit this event. */
  calendarId?: string;
  calendarName?: string;
  start?: string;
  end?: string;
  allDay?: boolean;
  location?: string;
  description?: string;
  /** False for calendars you may only read. */
  editable?: boolean;
  /** Set on a recurring event, so the dialog can offer "this or the series". */
  recurring?: boolean;
};

export type DraftReply = {
  id: string;
  messageId: string;
  from: string;
  fromEmail: string;
  subject: string;
  snippet: string;
  deadline: string;
  draft: string;
};

export type QuietEmail = {
  id: string;
  from: string;
  subject: string;
  reason: string;
  when: string;
};

export type ProactiveAction = {
  id: string;
  title: string;
  detail: string;
  status: "Done" | "Ready";
  messageId?: string;
  localHold?: boolean;
};

export type OpenLoop = {
  id: string;
  title: string;
  detail: string;
  doneByAgent: boolean;
  messageId?: string;
  draftId?: string;
  payment?: InvoiceData;
  mail?: {
    from: string;
    fromEmail: string;
    subject: string;
    snippet: string;
  };
  hold?: {
    title: string;
    when: string;
    detail: string;
  };
};

export type Upcoming = {
  id: string;
  when: string;
  title: string;
  detail: string;
  localHold?: boolean;
};

export type Brief = {
  source: "sample" | "user";
  messageCount: number;
  insight: { title: string; detail: string };
  events: CalendarEvent[];
  tomorrowEvents: CalendarEvent[];
  upcoming: Upcoming[];
  drafts: DraftReply[];
  quiet: QuietEmail[];
  actions: ProactiveAction[];
  loops: OpenLoop[];
};

export type ThemeChoice = "system" | "light" | "dark";
export type UnitChoice = "c" | "f";
export type SidebarMode = "pinned" | "floating";
export type Settings = {
  elevenLabsAan: boolean;
  /** Op deze Mac Hermes als alternatieve Sam-engine. */
  hermesAan: boolean;
  lokaleEngine: import("./agent/lokaal-vooruitzicht").Engine;
  skin: "cards" | "dashboard" | "gskin2" | "minimal";
  skin1: "cards" | "dashboard";
  skin2: "gskin2" | "minimal";
  /** Toon of verberg de sectie Weggewerkt in de rechterkolom. */
  toonWeggewerkt: boolean;
  /** Volledige naam die als afzender in e-mails meegaat. */
  emailName: string;
  displayName: string;
  theme: ThemeChoice;
  units: UnitChoice;
  locationMode: "auto" | "city";
  city: string;
  sidebarMode: SidebarMode;
  /** Tekstzoom in procenten (80–120); alleen tekst, niet de knoppen of de balk. */
  zoom: number;
  /** Thuis: Hue-brug (IP) en de application key uit de Hue-app. */
  hueBrug: string;
  hueSleutel: string;
  hueLampIds: number[];
  /** Welke woning op de Hue-straat je eigen woning is (0 = nog niet gekozen). */
  hueEigenHuis: number;
  hueCustomLightsAan: boolean;
  hueCustomLights: string[];
  /** Sonos-kamer waarmee de Thuis-bediening praat. */
  sonosKamer: string;
  /** Gekozen lettertype voor de post-it-notities. */
  notitieFont: NotitieFont;
  /** Tekstgrootte op de post-it-notities in procenten (80–150). */
  notitieTekstgrootte: number;
  /** Afvalkalender: URL, adres en gekozen bakken voor de tijdlijn. */
  afvalUrl: string;
  afvalPostcode: string;
  afvalHuisnummer: string;
  afvalBakken: AfvalBakId[];
};

export type WeatherForecast = {
  datum: string;
  tijd: string;
  actueelCelsius: number;
  gevoelCelsius: number | null;
  conditieNu: string;
  conditieVandaag: string;
  minimumCelsius: number;
  maximumCelsius: number;
  gevoelMinCelsius: number;
  gevoelMaxCelsius: number;
  maxNeerslagkansProcentVandaag: number;
  maxWindKmU: number;
  restVanDag: { minimumCelsius: number; maximumCelsius: number; maxNeerslagkansProcent: number } | null;
};

export type WeatherDay = {datum:string;conditieVerwachting:string;minimumCelsius:number;maximumCelsius:number;gevoelMinCelsius:number;gevoelMaxCelsius:number;maxNeerslagkansProcent:number;maxWindKmU:number};
export type WeatherNow = {
  temperature: number;
  unit: "C" | "F";
  condition: string;
  city: string | null;
  source: "gps" | "ip" | "city" | "vercel";
  forecast?: WeatherForecast;
  morgen?: WeatherDay|null;
  opgehaald?: number;
};

export type BriefRun = {
  at: string;
  messageCount: number;
  drafts: number;
  quiet: number;
  actions: number;
  upcoming: number;
};

export type UserWorkspace = {
  checked: string[];
  checkedAt: Record<string, number>;
  snoozes: Record<string, string>;
  snoozedAt: Record<string, number>;
  approved: string[];
  draftEdits: Record<string, string>;
  messages: RawMessage[];
  invoices: InvoiceData[];
  lastRun: string | null;
  runs: BriefRun[];
  migrated: boolean;
};

export type ConnectionStatus = {
  cronSecret: boolean;
  agentApiKey: boolean;
};
