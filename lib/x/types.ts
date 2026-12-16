import { verwijderEmoji } from "./tekst";

export type XAccount = {
  id: string;
  externalId: string | null;
  platform: string;
  accountType?: string;
  profileId: string | null;
  username: string | null;
  name: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  profileUrl: string | null;
  status: string;
  needsReconnect: boolean;
  isActive: boolean;
};

export type XMedia = {
  mediaKey?: string;
  type: "photo" | "video" | "animated_gif" | string;
  url: string | null;
  previewImageUrl: string | null;
  width?: number;
  height?: number;
  durationMs?: number;
  altText?: string;
};

export type XPollOption = { position: number; label: string; votes: number };

export type XPoll = {
  id?: string;
  options: XPollOption[];
  totalVotes: number;
  votingStatus?: string;
  endDatetime?: string | null;
  durationMinutes?: number;
};

export type XLiker = {
  id: string;
  username: string;
  name: string;
  avatarUrl: string;
};

export type XInteractie = {
  soort: "like";
  likers: XLiker[];
  totaal: number;
};

export type XPost = {
  id: string;
  text: string;
  createdAt: string;
  url: string;
  kind: "post" | "reply" | "quote" | "repost" | string;
  author: {
    id: string;
    username: string;
    name: string;
    avatarUrl: string;
  };
  conversationId: string | null;
  replyToId: string | null;
  replyToUserId: string | null;
  quotedId: string | null;
  repostedId: string | null;
  lang?: string;
  media: XMedia[];
  poll: XPoll | null;
  likes: number;
  reposts: number;
  replies: number;
  quotes: number;
  bookmarks?: number;
  impressions?: number;
  possiblySensitive?: boolean;
  /** Door Socialit meegeleverde of opgehaalde geciteerde tweet. */
  quotedTweet?: XPost | null;
  /** Originele tweet van een RT-wrapper, opgehaald als Socialit die niet meelevert. */
  retweetedTweet?: XPost | null;
  /** Interactie op deze post, zoals likes van andere accounts. */
  interactie?: XInteractie;
};

export type XBookmark = {
  tweet: XPost;
  savedAt: string;
};

export type XDMBijlage = { type: string; url: string | null };
export type XDMDeelnemer = { id: string; name: string | null; username: string | null; avatarUrl: string | null };
export type XDMBericht = {
  id: string;
  text: string;
  direction: "in" | "out" | string;
  sentAt: string;
  senderId: string;
  senderUsername: string | null;
  senderName: string | null;
  conversationId: string | null;
  eventType: string;
  attachments: XDMBijlage[];
};
export type XDMGesprek = {
  id: string;
  type: "one_to_one" | "group" | string;
  participants: XDMDeelnemer[];
  lastMessage: string;
  lastSenderId: string | null;
  updatedAt: string;
  unreadCount: number;
  messageCount: number;
  messages: XDMBericht[];
  /** Afkomstig uit de X Chat-lijst; berichten zijn daar end-to-end versleuteld. */
  isChat?: boolean;
};

export type XTimelinePage = {
  posts: XPost[];
  nextCursor: string | null;
};

const tekst = (waarde: unknown): string => {
  if (typeof waarde === "string") return waarde;
  if (typeof waarde === "number" && Number.isFinite(waarde)) return String(waarde);
  return "";
};

const getal = (waarde: unknown): number => {
  if (typeof waarde === "number" && Number.isFinite(waarde)) return Math.max(0, Math.round(waarde));
  if (typeof waarde === "string" && waarde.trim()) {
    const n = Number(waarde);
    if (Number.isFinite(n)) return Math.max(0, Math.round(n));
  }
  return 0;
};

const optioneelGetal = (waarde: unknown): number | undefined => {
  const n = getal(waarde);
  if (typeof waarde === "number" && Number.isFinite(waarde)) return Math.max(0, Math.round(waarde));
  return typeof waarde === "string" && waarde.trim() && Number.isFinite(Number(waarde)) ? n : undefined;
};

const httpsUrl = (waarde: unknown): string | null => {
  const s = tekst(waarde).trim();
  if (!s) return null;
  try {
    const url = new URL(s);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
};

const datumTekst = (waarde: unknown): string => {
  const s = tekst(waarde).trim();
  if (!s) return "";
  return Number.isFinite(Date.parse(s)) ? s : "";
};

/** X-snowflake (newest_event_id) → ISO-datum, voor X Chat zonder updated_at. */
function xSnowflakeDatum(waarde: unknown): string {
  const s = tekst(waarde).trim();
  if (!/^\d{15,25}$/.test(s)) return "";
  try {
    const ms = Number((BigInt(s) >> BigInt(22)) + BigInt(1288834974657));
    return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : "";
  } catch {
    return "";
  }
}

const object = (waarde: unknown): Record<string, unknown> | null =>
  waarde && typeof waarde === "object" && !Array.isArray(waarde) ? (waarde as Record<string, unknown>) : null;

export function normaliseerXLiker(waarde: unknown): XLiker | null {
  const raw = object(waarde);
  if (!raw) return null;
  const id = tekst(raw.id).trim();
  const username = tekst(raw.username).trim().replace(/^@/, "");
  if (!id && !username) return null;
  const name = verwijderEmoji(tekst(raw.name ?? raw.display_name)) || (username ? `@${username}` : "Onbekend");
  return { id, username, name, avatarUrl: httpsUrl(raw.avatar_url ?? raw.avatarUrl) ?? "" };
}

function normaliseerXInteractie(waarde: unknown): XInteractie | undefined {
  const raw = object(waarde);
  if (!raw || tekst(raw.soort).trim() !== "like") return undefined;
  const likers = (Array.isArray(raw.likers) ? raw.likers : [])
    .map(normaliseerXLiker)
    .filter((liker): liker is XLiker => Boolean(liker));
  if (!likers.length) return undefined;
  return { soort: "like", likers, totaal: Math.max(getal(raw.totaal), likers.length) };
}

export function normaliseerXPost(waarde: unknown, diepte = 0): XPost | null {
  const raw = object(waarde);
  if (!raw) return null;
  const id = tekst(raw.id).trim();
  if (!id) return null;
  const auteurRaw = object(raw.author) ?? {};
  const username = (tekst(raw.author_username ?? auteurRaw.username).trim()).replace(/^@/, "");
  const authorId = tekst(raw.author_id ?? (typeof raw.author === "string" ? raw.author : undefined) ?? auteurRaw.id).trim();
  const name = verwijderEmoji(tekst(raw.author_name ?? auteurRaw.name)) || (username ? `@${username}` : "Onbekend");
  const avatarUrl = httpsUrl(raw.author_avatar_url ?? auteurRaw.avatar_url) ?? "";
  const conversationId = tekst(raw.conversation_id ?? raw.conversationId).trim() || null;
  const replyToId = tekst(raw.reply_to_id ?? raw.parent_id ?? raw.in_reply_to_tweet_id ?? raw.replyToId).trim() || null;
  const replyToUserId = tekst(raw.in_reply_to_user_id).trim() || null;
  const quotedId = tekst(raw.quoted_id ?? raw.quotedId).trim() || null;
  const repostedId = tekst(raw.reposted_id ?? raw.repostedId).trim() || null;
  const kindRaw = tekst(raw.kind).trim();
  const kind = kindRaw || (repostedId ? "repost" : replyToId ? "reply" : quotedId ? "quote" : "post");
  const tekstRaw = tekst(raw.text ?? raw.full_text ?? object(raw.note_tweet)?.text);
  const url = httpsUrl(raw.url) ?? (username ? `https://x.com/${username}/status/${id}` : `https://x.com/i/status/${id}`);
  const mediaRaw = Array.isArray(raw.media) ? raw.media : [];
  const media: XMedia[] = mediaRaw.flatMap((item): XMedia[] => {
    const m = object(item);
    if (!m) return [];
    const type = tekst(m.type).trim() || "photo";
    const urlWaarde = httpsUrl(m.url ?? m.media_url_https) ?? httpsUrl(m.preview_image_url);
    if (!urlWaarde) return [];
    return [{
      mediaKey: tekst(m.media_key).trim() || undefined,
      type,
      url: httpsUrl(m.url ?? m.media_url_https),
      previewImageUrl: httpsUrl(m.preview_image_url) ?? httpsUrl(m.media_url_https),
      width: optioneelGetal(m.width),
      height: optioneelGetal(m.height),
      durationMs: optioneelGetal(m.duration_ms),
      altText: tekst(m.alt_text).trim() || undefined,
    }];
  });
  const pollRaw = object(raw.poll);
  let poll: XPoll | null = null;
  if (pollRaw) {
    const optiesRaw = Array.isArray(pollRaw.options) ? pollRaw.options : [];
    const opties = optiesRaw.flatMap((optie): XPollOption[] => {
      const o = object(optie);
      if (!o) return [];
      const label = tekst(o.label).trim();
      if (!label) return [];
      return [{ position: getal(o.position), label, votes: getal(o.votes) }];
    });
    if (opties.length) {
      const som = opties.reduce((totaal, optie) => totaal + optie.votes, 0);
      poll = {
        id: tekst(pollRaw.id).trim() || undefined,
        options: opties.sort((a, b) => a.position - b.position),
        totalVotes: optioneelGetal(pollRaw.total_votes) ?? som,
        votingStatus: tekst(pollRaw.voting_status).trim() || undefined,
        endDatetime: datumTekst(pollRaw.end_datetime) || null,
        durationMinutes: optioneelGetal(pollRaw.duration_minutes),
      };
    }
  }
  const publicMetrics = object(raw.public_metrics) ?? {};
  const quotedRaw = diepte < 1 ? object(raw.quotedTweet) : null;
  const quotedTweet = quotedRaw ? normaliseerXPost(quotedRaw, diepte + 1) : undefined;
  const retweetedRaw = diepte < 1 ? object(raw.retweetedTweet) : null;
  const retweetedTweet = retweetedRaw ? normaliseerXPost(retweetedRaw, diepte + 1) : undefined;
  const likes = getal(raw.likes ?? raw.like_count ?? publicMetrics.like_count);
  const reposts = getal(raw.reposts ?? raw.retweet_count ?? publicMetrics.retweet_count);
  const replies = getal(raw.replies ?? raw.reply_count ?? publicMetrics.reply_count);
  const quotes = getal(raw.quotes ?? raw.quote_count ?? publicMetrics.quote_count);
  const interactie = normaliseerXInteractie(raw.interactie);
  return {
    id,
    text: tekstRaw,
    createdAt: datumTekst(raw.created_at ?? raw.createdAt),
    url,
    kind,
    author: { id: authorId, username, name, avatarUrl },
    conversationId,
    replyToId,
    replyToUserId,
    quotedId,
    repostedId,
    lang: tekst(raw.lang).trim() || undefined,
    media,
    poll,
    likes,
    reposts,
    replies,
    quotes,
    bookmarks: optioneelGetal(raw.bookmarks ?? publicMetrics.bookmark_count),
    impressions: optioneelGetal(raw.impressions ?? publicMetrics.impression_count),
    possiblySensitive: typeof raw.possibly_sensitive === "boolean" ? raw.possibly_sensitive : undefined,
    ...(quotedTweet ? { quotedTweet } : {}),
    ...(retweetedTweet ? { retweetedTweet } : {}),
    ...(interactie ? { interactie } : {}),
  };
}

export function normaliseerXAccount(waarde: unknown): XAccount | null {
  const raw = object(waarde);
  if (!raw) return null;
  const id = tekst(raw.id).trim();
  if (!id) return null;
  const status = tekst(raw.status).trim() || "active";
  const needsReconnect = raw.needs_reconnect === true || status === "needs_reconnect";
  return {
    id,
    externalId: tekst(raw.external_id ?? raw.externalId).trim() || null,
    platform: tekst(raw.platform).trim().toLowerCase() || "x",
    accountType: tekst(raw.account_type).trim() || undefined,
    profileId: tekst(raw.profile_id).trim() || null,
    username: tekst(raw.username).trim() || null,
    name: tekst(raw.name).trim() || null,
    displayName: tekst(raw.display_name).trim() || null,
    avatarUrl: httpsUrl(raw.avatar_url),
    profileUrl: httpsUrl(raw.profile_url),
    status,
    needsReconnect,
    isActive: raw.is_active !== false && !needsReconnect,
  };
}

export function voegXPostsSamen(bestaand: XPost[], nieuw: XPost[]): XPost[] {
  const perId = new Map<string, XPost>();
  for (const post of [...bestaand, ...nieuw]) {
    if (!post?.id) continue;
    const eerder = perId.get(post.id);
    perId.set(post.id, eerder
      ? {
          ...eerder, ...post,
          media: post.media.length ? post.media : eerder.media,
          poll: post.poll ?? eerder.poll,
          quotedTweet: post.quotedTweet ?? eerder.quotedTweet,
          retweetedTweet: post.retweetedTweet ?? eerder.retweetedTweet,
          interactie: post.interactie ?? eerder.interactie,
        }
      : post);
  }
  return [...perId.values()].sort((a, b) => {
    const tijda = Date.parse(a.createdAt) || 0;
    const tijdb = Date.parse(b.createdAt) || 0;
    return tijdb - tijda || b.id.localeCompare(a.id);
  });
}

export function normaliseerXDMDeelnemer(waarde: unknown): XDMDeelnemer | null {
  const raw = object(waarde);
  if (!raw) return null;
  const id = tekst(raw.id ?? raw.external_id ?? raw.user_id).trim();
  if (!id) return null;
  const bijnaam = tekst(raw.username).trim().replace(/^@/, "");
  const naam = verwijderEmoji(tekst(raw.name ?? raw.display_name ?? raw.displayName));
  return {
    id,
    name: naam || null,
    username: bijnaam || null,
    avatarUrl: httpsUrl(raw.avatar_url ?? raw.avatarUrl ?? raw.profile_image_url_https),
  };
}

export function normaliseerXDMBericht(waarde: unknown): XDMBericht | null {
  const raw = object(waarde);
  if (!raw) return null;
  const id = tekst(raw.id).trim();
  if (!id) return null;
  const bijlagenRaw = Array.isArray(raw.attachments) ? raw.attachments : [];
  const attachments: XDMBijlage[] = bijlagenRaw.flatMap(item => {
    const bijlage = object(item);
    if (!bijlage) return [];
    const type = tekst(bijlage.type).trim() || "bestand";
    const url = httpsUrl(bijlage.url);
    return type || url ? [{ type, url }] : [];
  });
  const fromId = tekst(raw.from_id ?? raw.sender_id ?? raw.fromId).trim();
  const directionRaw = tekst(raw.direction).trim();
  return {
    id,
    text: tekst(raw.text),
    direction: directionRaw === "out" || directionRaw === "in" ? directionRaw : fromId ? "in" : "",
    sentAt: datumTekst(raw.sent_at ?? raw.created_at ?? raw.createdAt),
    senderId: fromId,
    senderUsername: tekst(raw.sender_username ?? raw.senderUsername).trim().replace(/^@/, "") || null,
    senderName: verwijderEmoji(tekst(raw.sender_name ?? raw.senderName)) || null,
    conversationId: tekst(raw.conversation_id ?? raw.conversationId).trim() || null,
    eventType: tekst(raw.event_type ?? raw.eventType).trim() || "MessageCreate",
    attachments,
  };
}

export function normaliseerXDMGesprek(waarde: unknown): XDMGesprek | null {
  const raw = object(waarde);
  if (!raw) return null;
  const id = tekst(raw.id ?? raw.conversation_id ?? raw.conversationId).trim();
  if (!id) return null;
  const deelnemersRaw = Array.isArray(raw.participants) ? raw.participants : [];
  const participants = deelnemersRaw
    .map(normaliseerXDMDeelnemer)
    .filter((deelnemer): deelnemer is XDMDeelnemer => Boolean(deelnemer));
  const berichtenRaw = Array.isArray(raw.messages) ? raw.messages : [];
  const messages = berichtenRaw
    .map(normaliseerXDMBericht)
    .filter((bericht): bericht is XDMBericht => Boolean(bericht))
    .sort((a, b) => (Date.parse(a.sentAt) || 0) - (Date.parse(b.sentAt) || 0));
  const laatsteBericht = messages.at(-1);
  const typeRaw = tekst(raw.type).trim();
  const type = typeRaw === "group" ? "group"
    : typeRaw === "direct" || typeRaw === "one_to_one" ? "one_to_one"
    : participants.length > 2 ? "group" : "one_to_one";
  const isChat = raw.is_chat === true || typeof raw.unread === "boolean" || typeof raw.newest_event_id === "string";
  const ongelezen = getal(raw.unread_count ?? raw.unreadCount);
  return {
    id,
    type,
    participants,
    lastMessage: tekst(raw.last_message ?? raw.lastMessage ?? laatsteBericht?.text),
    lastSenderId: tekst(raw.last_sender_id ?? raw.lastSenderId).trim() || laatsteBericht?.senderId || null,
    updatedAt: datumTekst(raw.updated_at ?? raw.updatedAt ?? laatsteBericht?.sentAt) || xSnowflakeDatum(raw.newest_event_id),
    unreadCount: ongelezen || (raw.unread === true ? 1 : 0),
    messageCount: Math.max(getal(raw.message_count ?? raw.messageCount), messages.length),
    messages,
    ...(isChat ? { isChat: true as const } : {}),
  };
}

export function voegXGesprekkenSamen(bestaand: XDMGesprek[], nieuw: XDMGesprek[]): XDMGesprek[] {
  const perId = new Map<string, XDMGesprek>();
  for (const gesprek of [...bestaand, ...nieuw]) {
    if (!gesprek?.id) continue;
    const eerder = perId.get(gesprek.id);
    perId.set(gesprek.id, eerder
      ? {
          ...eerder,
          ...gesprek,
          isChat: gesprek.isChat ?? eerder.isChat,
          participants: gesprek.participants.length ? gesprek.participants : eerder.participants,
          messages: gesprek.messages.length ? gesprek.messages : eerder.messages,
          lastMessage: gesprek.lastMessage || eerder.lastMessage,
          updatedAt: gesprek.updatedAt || eerder.updatedAt,
          unreadCount: Math.max(gesprek.unreadCount, eerder.unreadCount),
          messageCount: Math.max(gesprek.messageCount, eerder.messageCount),
        }
      : gesprek);
  }
  return [...perId.values()].sort((a, b) =>
    (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0) || b.id.localeCompare(a.id));
}

export function isXPostWaarde(waarde: unknown): waarde is XPost {
  return Boolean(normaliseerXPost(waarde));
}
