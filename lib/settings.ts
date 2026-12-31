import { CUSTOM_LICHTEN, LICHTPUNTEN } from "./hue/street";
import type { Settings } from "./types";
import { DEFAULT_NOTITIE_FONT, isNotitieFont } from "./notitie-fonts";
import {
  AFVAL_BAKKEN,
  AFVAL_STANDAARD_URL,
  isAfvalBakId,
  normaliseerAfvalInstellingen,
  type AfvalInstellingen,
} from "./afvalkalender";

export const SETTINGS_KEY = "brief-settings";
export const LAST_RUN_KEY = "brief-last-run";
export const CHECKED_KEY = "brief-checked-loops";
export const CHECKED_AT_KEY = "brief-checked-at";
export const SNOOZE_KEY = "brief-snoozed-invoices";
export const APPROVED_KEY = "brief-approved-drafts";
export const DRAFT_EDITS_KEY = "brief-draft-edits";
const AFVAL_SETTINGS_KEYS = ["afvalUrl", "afvalPostcode", "afvalHuisnummer", "afvalBakken"] as const;

export const defaultSettings: Settings = {
  displayName: "",
  emailName: "",
  theme: "system",
  skin: "cards",
  skin1: "cards",
  skin2: "gskin2",
  hermesAan: false,
  lokaleEngine: "ollama",
  elevenLabsAan: true,
  toonWeggewerkt: false,
  units: "c",
  locationMode: "auto",
  city: "",
  sidebarMode: "pinned",
  zoom: 100,
  hueBrug: "",
  hueSleutel: "",
  hueLampIds: [],
  hueEigenHuis: 0,
  hueCustomLightsAan: true,
  hueCustomLights: CUSTOM_LICHTEN,
  sonosKamer: "Woonkamer",
  notitieFont: DEFAULT_NOTITIE_FONT,
  notitieTekstgrootte: 100,
  afvalUrl: AFVAL_STANDAARD_URL,
  afvalPostcode: "",
  afvalHuisnummer: "",
  afvalBakken: AFVAL_BAKKEN.map((bak) => bak.id),
};

export const skins = { cards: "Cards", dashboard: "Atelier", gskin2: "Exquisite", minimal: "Minimal" } as const;

export function isSkin(skin: unknown): skin is Settings["skin"] {
  return typeof skin === "string" && Object.hasOwn(skins, skin);
}

export const isGskin2 = (skin: Settings["skin"]) => skin === "gskin2" || skin === "minimal";

export function metSkin(settings: Settings, skin: Settings["skin"]): Settings {
  return skin === "gskin2" || skin === "minimal"
    ? { ...settings, skin, skin2: skin }
    : { ...settings, skin, skin1: skin };
}

export function loadSettings(standaardSkin: Settings["skin"] = "cards"): Settings {
  if (typeof window === "undefined") return metSkin(defaultSettings, standaardSkin);
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return metSkin(defaultSettings, standaardSkin);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const settings: Settings = { ...defaultSettings };
    for (const key of Object.keys(defaultSettings) as (keyof Settings)[]) {
      // De afvalkalender-instellingen staan bij het account, niet in de lokale opslag.
      if ((AFVAL_SETTINGS_KEYS as readonly string[]).includes(key)) continue;
      if (!(key in parsed)) continue;
      (settings as Record<string, unknown>)[key] = parsed[key];
    }
    settings.hueLampIds = Array.isArray(settings.hueLampIds)
      ? [...new Set(settings.hueLampIds.filter(id=>Number.isSafeInteger(id) && id>0 && id<=0xffff_ffff))].slice(0,2) : [];
    settings.hueEigenHuis = Number.isInteger(settings.hueEigenHuis) && (settings.hueEigenHuis as number) >= 0 && (settings.hueEigenHuis as number) <= 5
      ? Math.min(4, settings.hueEigenHuis as number) : 0;
    settings.hueCustomLightsAan = settings.hueCustomLightsAan !== false;
    settings.hueCustomLights = Array.isArray(settings.hueCustomLights) ? settings.hueCustomLights.filter(id => LICHTPUNTEN.some(punt => punt.id === id)) : CUSTOM_LICHTEN;
    settings.elevenLabsAan = settings.elevenLabsAan !== false;
    settings.hermesAan = settings.hermesAan === true;
    settings.skin1 = settings.skin1 === "dashboard" ? "dashboard" : "cards";
    settings.skin2 = settings.skin2 === "minimal" ? "minimal" : "gskin2";
    const opgeslagenSkin=isSkin(parsed.skin)?parsed.skin:standaardSkin;
    // Gskin 1.0 is retired on desktop only. Retain the user's previous
    // Gskin2 variant and every other preference; the mobile cards renderer
    // is still the established PWA layout.
    const oudeDesktopSkin=isGskin2(standaardSkin)&&!isGskin2(opgeslagenSkin);
    Object.assign(settings,metSkin(settings,oudeDesktopSkin?settings.skin2:opgeslagenSkin));
    if (!["light","dark","system"].includes(settings.theme)) settings.theme = "system";
    if (!isNotitieFont(settings.notitieFont)) settings.notitieFont = DEFAULT_NOTITIE_FONT;
    if (!Number.isFinite(settings.notitieTekstgrootte)) settings.notitieTekstgrootte = 100;
    settings.notitieTekstgrootte = Math.min(150, Math.max(80, Math.round(settings.notitieTekstgrootte ?? 100)));
    if (typeof settings.afvalUrl !== "string") settings.afvalUrl = defaultSettings.afvalUrl;
    if (typeof settings.afvalPostcode !== "string") settings.afvalPostcode = "";
    if (typeof settings.afvalHuisnummer !== "string") settings.afvalHuisnummer = "";
    settings.afvalBakken = Array.isArray(settings.afvalBakken)
      ? [...new Set(settings.afvalBakken.filter(isAfvalBakId))]
      : [...defaultSettings.afvalBakken];
    // Oude standaardwaarden ("Daniel", en de korte tijd "John") vallen terug op
    // het lege veld met de grijze suggestie.
    if (settings.displayName === "Daniel" || settings.displayName === "John") {
      settings.displayName = defaultSettings.displayName;
    }
    const unknownKey = Object.keys(parsed).some((key) => !(key in defaultSettings));
    if (unknownKey||oudeDesktopSkin){try{saveSettings(settings);}catch{/* Keep the migrated in-memory preferences. */}}
    return settings;
  } catch {
    return metSkin(defaultSettings, standaardSkin);
  }
}

export function saveSettings(settings: Settings) {
  // De afvalkalender-instellingen horen bij het account (zie /api/afvalkalender/instellingen)
  // en worden niet lokaal bewaard.
  const {
    afvalUrl: _afvalUrl,
    afvalPostcode: _afvalPostcode,
    afvalHuisnummer: _afvalHuisnummer,
    afvalBakken: _afvalBakken,
    ...rest
  } = settings;
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(rest));
}

/** Leest de afvalkalender-instellingen uit de localStorage van vóór de accountopslag (eenmalige migratie). */
export function leesLokaleAfvalInstellingen(): AfvalInstellingen | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!AFVAL_SETTINGS_KEYS.some((key) => key in parsed)) return null;
    return normaliseerAfvalInstellingen({
      url: parsed.afvalUrl,
      postcode: parsed.afvalPostcode,
      huisnummer: parsed.afvalHuisnummer,
      bakken: parsed.afvalBakken,
    });
  } catch {
    return null;
  }
}

/** Haalt de afvalkalender-instellingen uit de lokale opslag; ze staan voortaan in het account. */
export function verwijderLokaleAfvalInstellingen() {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    let changed = false;
    for (const key of AFVAL_SETTINGS_KEYS) {
      if (key in parsed) {
        delete parsed[key];
        changed = true;
      }
    }
    if (changed) window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(parsed));
  } catch {
    // Ongeldige lokale opslag: niets op te ruimen.
  }
}

export function seedLastRun(now = new Date()): string {
  const existing = window.localStorage.getItem(LAST_RUN_KEY);
  if (existing) return existing;

  const seeded = new Date(now);
  seeded.setHours(7, 42, 0, 0);
  if (seeded.getTime() > now.getTime()) seeded.setDate(seeded.getDate() - 1);
  const iso = seeded.toISOString();
  window.localStorage.setItem(LAST_RUN_KEY, iso);
  return iso;
}

export function writeLastRun(iso: string) {
  window.localStorage.setItem(LAST_RUN_KEY, iso);
}

export function loadChecked(): string[] {
  try {
    const raw = window.localStorage.getItem(CHECKED_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export function saveChecked(ids: string[]) {
  window.localStorage.setItem(CHECKED_KEY, JSON.stringify(ids));
}

export function loadCheckedAt(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(CHECKED_AT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const next: Record<string, number> = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (typeof value === "number" && Number.isFinite(value)) next[id] = value;
    }
    return next;
  } catch {
    return {};
  }
}

export function saveCheckedAt(map: Record<string, number>) {
  window.localStorage.setItem(CHECKED_AT_KEY, JSON.stringify(map));
}

export function orderByCheckState<T extends { id: string }>(
  items: T[],
  checked: Set<string>,
  checkedAt: Record<string, number>,
  snoozed: Set<string> = new Set(),
  snoozedAt: Record<string, number> = {},
  urgentDue: Record<string, number> = {},
): T[] {
  const rank = (id: string) => {
    if (checked.has(id)) return 2;
    if (snoozed.has(id)) return 1;
    return 0;
  };
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const aRank = rank(a.item.id);
      const bRank = rank(b.item.id);
      if (aRank !== bRank) return aRank - bRank;
      if (aRank === 0) {
        const aDue = urgentDue[a.item.id];
        const bDue = urgentDue[b.item.id];
        const aUrgent = aDue != null;
        const bUrgent = bDue != null;
        if (aUrgent !== bUrgent) return aUrgent ? -1 : 1;
        if (aUrgent && bUrgent && aDue !== bDue) return aDue - bDue;
      }
      if (aRank === 1) {
        const at = snoozedAt[a.item.id] ?? 0;
        const bt = snoozedAt[b.item.id] ?? 0;
        if (at !== bt) return bt - at;
      }
      if (aRank === 2) {
        const at = checkedAt[a.item.id] ?? 0;
        const bt = checkedAt[b.item.id] ?? 0;
        if (at !== bt) return bt - at;
      }
      return a.index - b.index;
    })
    .map(({ item }) => item);
}

import { DAY_ROLLOVER_HOUR } from "./day-boundary";

export type SnoozeLabel = "1 day" | "3 days" | "One week" | "Two weeks" | "One month";

export const SNOOZE_CHOICES: SnoozeLabel[] = ["1 day", "3 days", "One week", "Two weeks", "One month"];

export function snoozeUntil(label: SnoozeLabel, now = new Date()): string {
  const end = new Date(now.getTime());
  if (label === "1 day") end.setDate(end.getDate() + 1);
  else if (label === "3 days") end.setDate(end.getDate() + 3);
  else if (label === "One week") end.setDate(end.getDate() + 7);
  else if (label === "Two weeks") end.setDate(end.getDate() + 14);
  else end.setMonth(end.getMonth() + 1);
  // Eindigt bij de dagrens van 05:00, zodat een snooze nooit midden in de nacht afloopt.
  end.setHours(DAY_ROLLOVER_HOUR, 0, 0, 0);
  return end.toISOString();
}

export function loadSnoozes(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(SNOOZE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const next: Record<string, string> = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (typeof value === "string" && Number.isFinite(Date.parse(value))) next[id] = value;
    }
    return next;
  } catch {
    return {};
  }
}

export function saveSnoozes(map: Record<string, string>) {
  window.localStorage.setItem(SNOOZE_KEY, JSON.stringify(map));
}

export function isSnoozeActive(until: string | undefined, now = new Date()): boolean {
  if (!until) return false;
  const end = Date.parse(until);
  return Number.isFinite(end) && end > now.getTime();
}

export function loadIdList(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export function saveIdList(key: string, ids: string[]) {
  window.localStorage.setItem(key, JSON.stringify(ids));
}

export function loadDraftEdits(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(DRAFT_EDITS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveDraftEdits(edits: Record<string, string>) {
  window.localStorage.setItem(DRAFT_EDITS_KEY, JSON.stringify(edits));
}

export function loadLegacyUserState(): {
  checked: string[];
  checkedAt: Record<string, number>;
  snoozes: Record<string, string>;
  approved: string[];
  draftEdits: Record<string, string>;
} | null {
  const checked = loadChecked();
  const checkedAt = loadCheckedAt();
  const snoozes = loadSnoozes();
  const approved = loadIdList(APPROVED_KEY);
  const draftEdits = loadDraftEdits();
  const hasData =
    checked.length > 0 ||
    approved.length > 0 ||
    Object.keys(checkedAt).length > 0 ||
    Object.keys(snoozes).length > 0 ||
    Object.keys(draftEdits).length > 0;
  if (!hasData) return null;
  return { checked, checkedAt, snoozes, approved, draftEdits };
}

export function clearLegacyUserState() {
  if (typeof window === "undefined") return;
  for (const key of [CHECKED_KEY, CHECKED_AT_KEY, SNOOZE_KEY, APPROVED_KEY, "brief-sent-drafts", DRAFT_EDITS_KEY, "brief-mail-moves"]) {
    window.localStorage.removeItem(key);
  }
}

export function prefersDark(): boolean {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolveDark(theme: Settings["theme"]): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return prefersDark();
}
