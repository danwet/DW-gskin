import "server-only";

import { normaliseerXAccount, normaliseerXDMBericht, normaliseerXDMGesprek, normaliseerXPost, normaliseerXLiker, voegXGesprekkenSamen, type XAccount, type XDMBericht, type XDMGesprek, type XLiker, type XPost } from "./types";
import { eersteXStatusId } from "./tekst";

const STANDAARD_BASIS = "https://api.socialit.com/v1";

type QueryWaarde = string | number | boolean | null | undefined;

export class SocialitError extends Error {
  status: number;
  type: string;
  code: string;
  missingScopes: string[];
  reconnectUrl?: string;
  platform?: string;
  platformCode?: string | number;
  requestId?: string;

  constructor(status: number, type: string, bericht: string, extra: {
    code?: string;
    missingScopes?: string[];
    reconnectUrl?: string;
    platform?: string;
    platformCode?: string | number;
    requestId?: string;
  } = {}) {
    super(bericht);
    this.name = "SocialitError";
    this.status = status;
    this.type = type;
    this.code = extra.code ?? type;
    this.missingScopes = extra.missingScopes ?? [];
    this.reconnectUrl = extra.reconnectUrl;
    this.platform = extra.platform;
    this.platformCode = extra.platformCode;
    this.requestId = extra.requestId;
  }
}

export function socialitBasis(): string {
  return (process.env.SOCIALIT_API_BASE_URL?.trim() || STANDAARD_BASIS).replace(/\/+$/, "");
}

export function socialitApiKey(): string | undefined {
  return process.env.SOCIALIT_API_KEY?.trim() || undefined;
}

export function socialitConfigured(): boolean {
  return Boolean(socialitApiKey());
}

function socialitUrl(pad: string, query?: Record<string, QueryWaarde>): URL {
  const url = new URL(socialitBasis() + (pad.startsWith("/") ? pad : `/${pad}`));
  for (const [sleutel, waarde] of Object.entries(query ?? {})) {
    if (waarde === undefined || waarde === null || waarde === "") continue;
    url.searchParams.set(sleutel, String(waarde));
  }
  return url;
}

export async function socialitVerzoek<T>(
  pad: string,
  opts: {
    methode?: string;
    query?: Record<string, QueryWaarde>;
    body?: unknown;
    idempotencyKey?: string;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const key = socialitApiKey();
  if (!key) throw new SocialitError(503, "not_configured", "Socialit API-key ontbreekt.");
  const url = socialitUrl(pad, opts.query);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    Accept: "application/json",
  };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.methode ?? "GET",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
    });
  } catch {
    throw new SocialitError(0, "network_error", "Socialit is tijdelijk niet bereikbaar.");
  }
  const ruw = await res.text().catch(() => "");
  let data: unknown = null;
  if (ruw) {
    try { data = JSON.parse(ruw); } catch { data = null; }
  }
  if (!res.ok) {
    const fout = data && typeof data === "object" && !Array.isArray(data) && "error" in data
      ? (data as { error?: Record<string, unknown> }).error ?? {}
      : {};
    const type = typeof fout.type === "string" ? fout.type : "api_error";
    const code = typeof fout.code === "string" ? fout.code : type;
    const bericht = typeof fout.message === "string" && fout.message.trim()
      ? fout.message.trim()
      : `Socialit gaf status ${res.status}.`;
    const scopes = Array.isArray(fout.missing_scopes) ? fout.missing_scopes.filter((s): s is string => typeof s === "string")
      : Array.isArray(fout.scopes) ? fout.scopes.filter((s): s is string => typeof s === "string")
      : [];
    throw new SocialitError(res.status, type, bericht, {
      code,
      missingScopes: scopes,
      reconnectUrl: typeof fout.reconnect_url === "string" ? fout.reconnect_url : undefined,
      platform: typeof fout.platform === "string" ? fout.platform : undefined,
      platformCode: typeof fout.platform_code === "string" || typeof fout.platform_code === "number" ? fout.platform_code : undefined,
      requestId: data && typeof data === "object" && !Array.isArray(data) && typeof (data as { request_id?: unknown }).request_id === "string"
        ? (data as { request_id: string }).request_id
        : undefined,
    });
  }
  return data as T;
}

type RawAccount = Record<string, unknown>;
type LijstRespons = { data?: unknown[]; next_page_url?: string | null };

let accountsCache: { opgehaald: number; accounts: XAccount[] } | null = null;
const ACCOUNTS_TTL = 15 * 60_000;

export async function lijstXAccounts(force = false): Promise<XAccount[]> {
  if (!force && accountsCache && Date.now() - accountsCache.opgehaald < ACCOUNTS_TTL) {
    return accountsCache.accounts;
  }
  const antwoord = await socialitVerzoek<LijstRespons>("/accounts", {
    query: { platform: "x", limit: 100 },
  });
  const accounts = (antwoord?.data ?? [])
    .map(item => normaliseerXAccount(item as RawAccount))
    .filter((item): item is XAccount => Boolean(item) && (item as XAccount).platform === "x")
    .sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.id.localeCompare(b.id));
  accountsCache = { opgehaald: Date.now(), accounts };
  return accounts;
}

export function wisXAccountsCache() {
  accountsCache = null;
}

export async function resolveerXAccount(): Promise<XAccount> {
  const accounts = await lijstXAccounts();
  const voorkeur = process.env.SOCIALIT_X_ACCOUNT_ID?.trim();
  const gekozen = voorkeur
    ? accounts.find(account => account.id === voorkeur)
    : accounts.find(account => account.isActive) ?? accounts[0];
  if (!gekozen) {
    throw new SocialitError(409, "not_connected", "Er is nog geen X-account gekoppeld.");
  }
  if (gekozen.needsReconnect || !gekozen.isActive) {
    throw new SocialitError(409, "needs_reconnect", "De X-verbinding moet opnieuw worden geautoriseerd.", {
      code: "needs_reconnect",
      reconnectUrl: `/api/x/connect?reconnect=${encodeURIComponent(gekozen.id)}`,
    });
  }
  return gekozen;
}

export async function startXVerbinding(origin: string, reconnectAccountId?: string | null): Promise<{ url: string; state: string; expiresAt?: string }> {
  const query: Record<string, QueryWaarde> = {
    redirect_url: `${origin}/api/x/callback`,
    scope_set: "focus",
  };
  const profiel = process.env.SOCIALIT_PROFILE_ID?.trim();
  if (profiel) query.profile_id = profiel;
  if (reconnectAccountId) query.reconnect_account_id = reconnectAccountId;
  const antwoord = await socialitVerzoek<{ url?: string; auth_url?: string; state?: string; expires_at?: string }>("/connect/x", { query });
  const url = antwoord?.url ?? antwoord?.auth_url ?? "";
  if (!url || !/^https:\/\//i.test(url)) throw new SocialitError(502, "api_error", "Socialit gaf geen geldige autorisatie-URL terug.");
  return { url, state: antwoord?.state ?? "", expiresAt: antwoord?.expires_at };
}

export async function verbreekXVerbinding(accountId: string): Promise<void> {
  await socialitVerzoek(`/accounts/${encodeURIComponent(accountId)}`, { methode: "DELETE" });
  wisXAccountsCache();
}

export async function xAccountGezondheid(accountId: string): Promise<Record<string, unknown> | null> {
  try {
    return await socialitVerzoek<Record<string, unknown>>(`/accounts/${encodeURIComponent(accountId)}/health`);
  } catch {
    return null;
  }
}

type RemoteLijst = { data?: unknown[]; next_cursor?: string | null; has_more?: boolean };

export async function xFollowingTimeline(accountId: string, cursor?: string | null, limit = 10): Promise<{ posts: XPost[]; nextCursor: string | null }> {
  const antwoord = await socialitVerzoek<RemoteLijst>(`/accounts/${encodeURIComponent(accountId)}/x/home-timeline`, {
    query: { limit, cursor: cursor || undefined },
  });
  const posts = (antwoord?.data ?? [])
    .map(normaliseerXPost)
    .filter((post): post is XPost => Boolean(post));
  return { posts, nextCursor: antwoord?.next_cursor ?? null };
}

/** Reacties op je recente posts (zonder post_id), nieuwste eerst. */
export async function xRecenteReacties(accountId: string, cursor?: string | null, limit = 10): Promise<{ replies: XPost[]; nextCursor: string | null }> {
  const antwoord = await socialitVerzoek<RemoteLijst>(`/accounts/${encodeURIComponent(accountId)}/x/replies`, {
    query: { limit, cursor: cursor || undefined },
  });
  const replies = (antwoord?.data ?? [])
    .map(normaliseerXPost)
    .filter((post): post is XPost => Boolean(post))
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  return { replies, nextCursor: antwoord?.next_cursor ?? null };
}

/** Posts van anderen die jou noemen, nieuwste eerst. */
export async function xRecenteMentions(accountId: string, cursor?: string | null, limit = 10): Promise<{ mentions: XPost[]; nextCursor: string | null }> {
  const antwoord = await socialitVerzoek<RemoteLijst>(`/accounts/${encodeURIComponent(accountId)}/x/mentions`, {
    query: { limit, cursor: cursor || undefined },
  });
  const mentions = (antwoord?.data ?? [])
    .map(normaliseerXPost)
    .filter((post): post is XPost => Boolean(post))
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  return { mentions, nextCursor: antwoord?.next_cursor ?? null };
}

/** Je eigen recente posts, inclusief reacties; nieuwste eerst. */
export async function xEigenPosts(accountId: string, cursor?: string | null, limit = 20): Promise<{ posts: XPost[]; nextCursor: string | null }> {
  const antwoord = await socialitVerzoek<RemoteLijst>(`/accounts/${encodeURIComponent(accountId)}/x/posts`, {
    query: { limit, cursor: cursor || undefined },
  });
  const posts = (antwoord?.data ?? [])
    .map(normaliseerXPost)
    .filter((post): post is XPost => Boolean(post))
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  return { posts, nextCursor: antwoord?.next_cursor ?? null };
}

/** Accounts die een bepaalde post hebben geliked. */
export async function xLikingUsers(accountId: string, tweetId: string, limit = 20): Promise<{ likers: XLiker[]; totaal: number }> {
  const antwoord = await socialitVerzoek<RemoteLijst & { total?: number }>(`/accounts/${encodeURIComponent(accountId)}/x/liking-users`, {
    query: { post_id: tweetId, limit },
  });
  const likers = (antwoord?.data ?? [])
    .map(normaliseerXLiker)
    .filter((liker): liker is XLiker => Boolean(liker));
  const totaal = Math.max(
    typeof antwoord?.total === "number" && Number.isFinite(antwoord.total) ? Math.max(0, Math.round(antwoord.total)) : 0,
    likers.length,
  );
  return { likers, totaal };
}

export async function xGesprekken(accountId: string, cursor?: string | null, limit = 5, timeoutMs = 20_000): Promise<{ gesprekken: XDMGesprek[]; nextCursor: string | null }> {
  const antwoord = await socialitVerzoek<RemoteLijst>(`/accounts/${encodeURIComponent(accountId)}/x/conversations`, {
    query: { limit, cursor: cursor || undefined },
    timeoutMs,
  });
  const gesprekken = (antwoord?.data ?? [])
    .map(normaliseerXDMGesprek)
    .filter((gesprek): gesprek is XDMGesprek => Boolean(gesprek))
    .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
  return { gesprekken, nextCursor: antwoord?.next_cursor ?? null };
}

function sorteerGesprekken(gesprekken: XDMGesprek[]) {
  return [...gesprekken].sort((a, b) =>
    (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0) || b.id.localeCompare(a.id));
}

/** Alle legacy-DM-gesprekken, over alle pagina's. */
export async function xLegacyGesprekkenAlles(accountId: string): Promise<XDMGesprek[]> {
  const uniek = new Map<string, XDMGesprek>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  for (let pagina = 0; pagina < 20; pagina++) {
    const antwoord = await xGesprekken(accountId, cursor, 100, 6_000);
    for (const gesprek of antwoord.gesprekken) if (!uniek.has(gesprek.id)) uniek.set(gesprek.id, gesprek);
    const volgende = antwoord.nextCursor;
    if (!volgende || volgende === cursor || cursors.has(volgende)) break;
    cursors.add(volgende);
    cursor = volgende;
  }
  return sorteerGesprekken([...uniek.values()]);
}

/** X Chat-gesprekken (metadata; berichten zijn end-to-end versleuteld). */
export async function xChatGesprekken(
  accountId: string, cursor?: string | null, limit = 100, folder: "inbox" | "requests" = "inbox",
): Promise<{ gesprekken: XDMGesprek[]; nextCursor: string | null; hasMore: boolean }> {
  const antwoord = await socialitVerzoek<RemoteLijst>(`/accounts/${encodeURIComponent(accountId)}/x/chat-conversations`, {
    query: { limit, cursor: cursor || undefined, folder },
  });
  const gesprekken = (antwoord?.data ?? [])
    .map(normaliseerXDMGesprek)
    .filter((gesprek): gesprek is XDMGesprek => Boolean(gesprek))
    .map(gesprek => ({ ...gesprek, isChat: true as const }));
  const nextCursor = typeof antwoord?.next_cursor === "string" && antwoord.next_cursor ? antwoord.next_cursor : null;
  return { gesprekken, nextCursor, hasMore: antwoord?.has_more === true };
}

/** Alle X Chat-gesprekken over alle pagina's. */
export async function xChatGesprekkenAlles(accountId: string): Promise<XDMGesprek[]> {
  const uniek = new Map<string, XDMGesprek>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  for (let pagina = 0; pagina < 20; pagina++) {
    const antwoord = await xChatGesprekken(accountId, cursor, 100);
    for (const gesprek of antwoord.gesprekken) if (!uniek.has(gesprek.id)) uniek.set(gesprek.id, gesprek);
    const volgende = antwoord.nextCursor;
    if (!volgende || volgende === cursor || cursors.has(volgende)) break;
    cursors.add(volgende);
    cursor = volgende;
    if (!antwoord.hasMore && !volgende) break;
  }
  return sorteerGesprekken([...uniek.values()]);
}

export async function xStuurDm(accountId: string, gesprekId: string, tekst: string, media?: string | null, idempotencyKey?: string): Promise<XDMBericht> {
  const antwoord = await socialitVerzoek<unknown>(`/accounts/${encodeURIComponent(accountId)}/x/dm-events`, {
    methode: "POST",
    body: {
      conversation_id: gesprekId,
      ...(tekst ? { text: tekst } : {}),
      ...(media ? { media } : {}),
    },
    idempotencyKey,
  });
  const bron = antwoord && typeof antwoord === "object" && !Array.isArray(antwoord) && "result" in antwoord
    ? (antwoord as { result?: unknown }).result
    : antwoord;
  const bericht = normaliseerXDMBericht(bron) ?? normaliseerXDMBericht(antwoord);
  if (!bericht) throw new SocialitError(502, "api_error", "Socialit gaf geen geldig DM-bericht terug.");
  return {
    ...bericht,
    conversationId: bericht.conversationId ?? gesprekId,
    direction: bericht.direction || "out",
  };
}

const LEGACY_GESPREK_ID = /^(?:[0-9]{1,19}-[0-9]{1,19}|[0-9]{15,19})$/;

async function xLegacyGesprek(accountId: string, gesprekId: string): Promise<XDMGesprek | null> {
  const pad = `/accounts/${encodeURIComponent(accountId)}/x/conversations/${encodeURIComponent(gesprekId)}`;
  const eerste = await socialitVerzoek<unknown>(pad, { timeoutMs: 6_000 });
  let gesprek = normaliseerXDMGesprek(eerste);
  if (!gesprek) return null;
  let cursor = typeof (eerste as { next_cursor?: unknown } | null)?.next_cursor === "string"
    ? (eerste as { next_cursor: string }).next_cursor : null;
  const gebruikte = new Set<string>();
  const gezieneBerichten = new Set(gesprek.messages.map(bericht => bericht.id));
  while (cursor && !gebruikte.has(cursor) && gebruikte.size < 10) {
    gebruikte.add(cursor);
    let vervolg: unknown;
    try {
      vervolg = await socialitVerzoek<unknown>(pad, { query: { cursor }, timeoutMs: 6_000 });
    } catch {
      break;
    }
    const deel = normaliseerXDMGesprek(vervolg);
    const nieuw = deel?.messages.filter(bericht => !gezieneBerichten.has(bericht.id)) ?? [];
    if (!deel || !nieuw.length) break;
    for (const bericht of nieuw) gezieneBerichten.add(bericht.id);
    const messages: XDMBericht[] = [...gesprek.messages, ...nieuw]
      .sort((a, b) => (Date.parse(a.sentAt) || 0) - (Date.parse(b.sentAt) || 0));
    gesprek = {
      ...gesprek,
      messages,
      messageCount: Math.max(gesprek.messageCount, deel.messageCount, messages.length),
      lastMessage: gesprek.lastMessage || deel.lastMessage,
      updatedAt: gesprek.updatedAt || deel.updatedAt,
    };
    const volgende = typeof (vervolg as { next_cursor?: unknown } | null)?.next_cursor === "string"
      ? (vervolg as { next_cursor: string }).next_cursor : null;
    if (!volgende || volgende === cursor) break;
    cursor = volgende;
  }
  return gesprek;
}

export async function xGesprek(accountId: string, gesprekId: string): Promise<XDMGesprek> {
  const chatBelofte = socialitVerzoek<unknown>(
    `/accounts/${encodeURIComponent(accountId)}/x/chat-conversations/${encodeURIComponent(gesprekId)}`,
  ).then(waarde => {
    const gesprek = normaliseerXDMGesprek(waarde);
    return gesprek ? { ...gesprek, isChat: true as const } : null;
  });
  const legacyBelofte = LEGACY_GESPREK_ID.test(gesprekId)
    ? xLegacyGesprek(accountId, gesprekId)
    : Promise.resolve(null);
  const [chatResultaat, legacyResultaat] = await Promise.allSettled([chatBelofte, legacyBelofte]);
  const chat = chatResultaat.status === "fulfilled" ? chatResultaat.value : null;
  const legacy = legacyResultaat.status === "fulfilled" ? legacyResultaat.value : null;
  if (chat && legacy) return voegXGesprekkenSamen([chat], [legacy])[0];
  if (chat) return chat;
  if (legacy) return legacy;
  if (chatResultaat.status === "rejected") throw chatResultaat.reason;
  if (legacyResultaat.status === "rejected") throw legacyResultaat.reason;
  throw new SocialitError(502, "api_error", "Socialit gaf geen geldig DM-gesprek terug.");
}

export async function xTweet(accountId: string, tweetId: string): Promise<XPost> {
  try {
    const antwoord = await socialitVerzoek<unknown>(`/accounts/${encodeURIComponent(accountId)}/x/posts/${encodeURIComponent(tweetId)}`);
    const post = normaliseerXPost(antwoord);
    if (!post) throw new SocialitError(404, "not_found", "Tweet niet gevonden.");
    return post;
  } catch (fout) {
    if (!(fout instanceof SocialitError) || fout.status !== 404) throw fout;
  }
  const antwoord = await socialitVerzoek<unknown>(`/accounts/${encodeURIComponent(accountId)}/x/tweets/${encodeURIComponent(tweetId)}`);
  const post = normaliseerXPost(antwoord);
  if (!post) throw new SocialitError(404, "not_found", "Tweet niet gevonden.");
  return post;
}

export async function xReacties(accountId: string, tweetId: string, cursor?: string | null, limit = 10): Promise<{ replies: XPost[]; nextCursor: string | null }> {
  const antwoord = await socialitVerzoek<RemoteLijst>(`/accounts/${encodeURIComponent(accountId)}/x/replies`, {
    query: { post_id: tweetId, limit, cursor: cursor || undefined },
  });
  const replies = (antwoord?.data ?? [])
    .map(normaliseerXPost)
    .filter((post): post is XPost => post !== null && post.id !== tweetId);
  return { replies, nextCursor: antwoord?.next_cursor ?? null };
}

export async function xPlaatsReactie(accountId: string, replyToId: string, tekst: string, idempotencyKey?: string): Promise<XPost> {
  const antwoord = await socialitVerzoek<unknown>(`/accounts/${encodeURIComponent(accountId)}/x/replies`, {
    methode: "POST",
    body: { reply_to_id: replyToId, text: tekst },
    idempotencyKey,
  });
  const post = normaliseerXPost(antwoord);
  if (!post) throw new SocialitError(502, "api_error", "Socialit gaf geen geldige reactie terug.");
  return post;
}

export async function xLike(accountId: string, tweetId: string, idempotencyKey?: string): Promise<void> {
  await socialitVerzoek(`/accounts/${encodeURIComponent(accountId)}/x/posts/${encodeURIComponent(tweetId)}/like`, {
    methode: "POST",
    body: {},
    idempotencyKey,
  });
}

export async function xUnlike(accountId: string, tweetId: string, idempotencyKey?: string): Promise<void> {
  await socialitVerzoek(`/accounts/${encodeURIComponent(accountId)}/x/posts/${encodeURIComponent(tweetId)}/unlike`, {
    methode: "POST",
    body: {},
    idempotencyKey,
  });
}

export async function xRepost(accountId: string, tweetId: string, idempotencyKey?: string): Promise<void> {
  await socialitVerzoek(`/accounts/${encodeURIComponent(accountId)}/x/posts/${encodeURIComponent(tweetId)}/repost`, {
    methode: "POST",
    body: {},
    idempotencyKey,
  });
}

export async function xUndoRepost(accountId: string, tweetId: string, idempotencyKey?: string): Promise<void> {
  await socialitVerzoek(`/accounts/${encodeURIComponent(accountId)}/x/posts/${encodeURIComponent(tweetId)}/undo-repost`, {
    methode: "POST",
    body: {},
    idempotencyKey,
  });
}

export type XFoutPayload = {
  error: string;
  code: string;
  reconnectUrl?: string;
  missingScopes?: string[];
};

export function xFoutAntwoord(fout: unknown): { status: number; body: XFoutPayload } {
  if (!(fout instanceof SocialitError)) {
    return { status: 502, body: { error: "X is tijdelijk niet beschikbaar.", code: "unavailable" } };
  }
  const code = fout.code;
  if (code === "not_configured") {
    return { status: 503, body: { error: "Socialit is nog niet geconfigureerd. Zet SOCIALIT_API_KEY op de server.", code } };
  }
  if (code === "not_connected") {
    return { status: 409, body: { error: "Koppel eerst je X-account via Instellingen → Accounts.", code } };
  }
  if (code === "needs_reconnect") {
    return { status: 409, body: { error: "De X-verbinding is verlopen. Koppel je account opnieuw.", code, reconnectUrl: fout.reconnectUrl ?? "/api/x/connect" } };
  }
  if (code === "insufficient_credits" || fout.status === 402) {
    return { status: 402, body: { error: "Het X API-tegoed is op. Vul prepaid credits aan in Socialit → Billing.", code: "credits" } };
  }
  if (fout.type === "rate_limit_error" || fout.status === 429) {
    return { status: 429, body: { error: "De X API-limiet is bereikt. Probeer het later opnieuw.", code: "rate_limit" } };
  }
  if (code === "feature_unavailable") {
    return { status: 403, body: { error: "Socialit is voor deze X-scope nog niet goedgekeurd; opnieuw verbinden helpt niet.", code } };
  }
  if (fout.missingScopes.length > 0 || code === "missing_scopes") {
    return { status: 403, body: {
      error: "De X-koppeling mist toestemming voor deze actie. Verbind opnieuw met de juiste rechten.",
      code: "missing_scopes", missingScopes: fout.missingScopes,
      reconnectUrl: fout.reconnectUrl ?? "/api/x/connect",
    } };
  }
  if (fout.type === "authentication_error" || fout.status === 401) {
    return { status: 502, body: { error: "Socialit-koppeling is ongeldig. Controleer SOCIALIT_API_KEY en de X-verbinding.", code: "auth" } };
  }
  if (fout.status === 404 || code === "not_found") {
    return { status: 404, body: { error: "Tweet niet gevonden of niet meer beschikbaar.", code: "not_found" } };
  }
  if (fout.status === 403 || fout.type === "permission_error") {
    return { status: 403, body: { error: fout.message || "Geen toegang tot deze X-actie.", code: code || "permission", reconnectUrl: fout.reconnectUrl } };
  }
  if (fout.status === 0 || fout.type === "network_error" || fout.status >= 500) {
    return { status: 502, body: { error: "X is tijdelijk niet beschikbaar. Probeer het later opnieuw.", code: "unavailable" } };
  }
  return { status: 502, body: { error: fout.message || "X-actie mislukt.", code: code || "unavailable" } };
}

/** X API-prijsinformatie (voor diagnose/instellingen; vereist Socialit-key). */
export async function xApiPricing(): Promise<unknown> {
  return socialitVerzoek("/billing/x-pricing");
}

export const X_REACTIES_TTL_MS = 30 * 60_000;
