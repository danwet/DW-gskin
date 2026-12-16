"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { Loader2, RefreshCw, Reply } from "lucide-react";
import type { XPost } from "@/lib/x/types";
import { xFoutMelding } from "@/lib/x/client";
import { xDatum } from "@/lib/x/tekst";
import { XLogo } from "./XLogo";
import { XTweetKaart } from "./XTweet";
import { XTweetPreview } from "./XTweetPreview";
import { useXBookmarks } from "./useXBookmarks";
import { useGskinDocumentvel } from "./GskinDocumentvel";

type FoutInfo = { melding: string; code?: string; reconnectUrl?: string };

type TimelineAntwoord = {
  posts?: XPost[];
  nextCursor?: string | null;
  fetchedAt?: number;
  stale?: boolean;
  warning?: unknown;
  error?: string;
  code?: string;
  reconnectUrl?: string;
};

function foutInfo(data: unknown, terugval: string): FoutInfo {
  const raw = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {};
  return {
    melding: xFoutMelding(data, terugval),
    code: typeof raw.code === "string" ? raw.code : undefined,
    reconnectUrl: typeof raw.reconnectUrl === "string" ? raw.reconnectUrl : undefined,
  };
}

const koppelKnop = "focus-ring inline-flex items-center gap-2 rounded-full bg-[var(--blue)] px-4 py-2 text-[13px] font-semibold text-white no-underline";
const zachtKnop = "glass-chip focus-ring inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[13px] font-medium text-[var(--ink)]";

type XFeedBron = "timeline" | "replies";

function XFeed({ bron }: { bron: XFeedBron }) {
  const isReplies = bron === "replies";
  const apiPad = isReplies ? "/api/x/replies" : "/api/x/timeline";
  const [posts, zetPosts] = useState<XPost[]>([]);
  const [nextCursor, zetNextCursor] = useState<string | null>(null);
  const [fetchedAt, zetFetchedAt] = useState<number | null>(null);
  const [laden, zetLaden] = useState(true);
  const [verversen, zetVerversen] = useState(false);
  const [fout, zetFout] = useState<FoutInfo | null>(null);
  const [verversFout, zetVerversFout] = useState("");
  const [meerBezig, zetMeerBezig] = useState(false);
  const [meerFout, zetMeerFout] = useState("");
  const [laadZichtbaar, zetLaadZichtbaar] = useState(false);
  const eersteKeer = useRef(true);
  const bezig = useRef(false);
  const meerBezigRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const postsRef = useRef<XPost[]>([]);
  const { ids: bookmarked, wissel } = useXBookmarks();
  const documentvel = useGskinDocumentvel();
  useEffect(() => { postsRef.current = posts; }, [posts]);

  const laad = useCallback(async (force = false) => {
    if (bezig.current) return;
    bezig.current = true;
    const eerste = eersteKeer.current;
    if (eerste) zetLaden(true); else zetVerversen(true);
    if (!force) zetVerversFout("");
    try {
      const r = await fetch(`${apiPad}${force ? "?force=1" : ""}`, { cache: "no-store" });
      const data = await r.json().catch(() => ({})) as TimelineAntwoord;
      if (!r.ok) {
        const info = foutInfo(data, isReplies ? "Replies konden niet worden geladen." : "X-timeline kon niet worden geladen.");
        if (eerste) zetFout(info);
        else zetVerversFout(info.melding);
        return;
      }
      zetFout(null);
      const nieuw = Array.isArray(data.posts) ? data.posts : [];
      zetPosts(nieuw);
      zetNextCursor(typeof data.nextCursor === "string" && data.nextCursor ? data.nextCursor : null);
      zetFetchedAt(typeof data.fetchedAt === "number" ? data.fetchedAt : null);
      if (data.stale && data.warning) zetVerversFout(foutInfo(data.warning, "X is tijdelijk niet beschikbaar.").melding);
      else zetVerversFout("");
    } catch {
      const melding = "X is tijdelijk niet beschikbaar. Probeer het later opnieuw.";
      if (eerste) zetFout({ melding, code: "unavailable" });
      else zetVerversFout(melding);
    } finally {
      eersteKeer.current = false;
      bezig.current = false;
      zetLaden(false);
      zetVerversen(false);
    }
  }, [apiPad, isReplies]);

  useEffect(() => {
    void laad(false);
  }, [laad]);

  // De Mac-app ververst de cache elke 15 minuten op de achtergrond; deze
  // component leest daarna de bijgewerkte cache uit (zonder extra X-calls).
  useEffect(() => {
    if (!isReplies) return;
    const bijgewerkt = () => { void laad(false); };
    window.addEventListener("gskin2:x-periodiek-ververst", bijgewerkt);
    return () => window.removeEventListener("gskin2:x-periodiek-ververst", bijgewerkt);
  }, [laad, isReplies]);

  // Als de server uit cache antwoordt, hoeft er geen laadmelding te knipperen.
  useEffect(() => {
    if (!laden || posts.length) {
      zetLaadZichtbaar(false);
      return;
    }
    const timer = window.setTimeout(() => zetLaadZichtbaar(true), 500);
    return () => window.clearTimeout(timer);
  }, [laden, posts.length]);

  const laadMeer = useCallback(async () => {
    if (!nextCursor || meerBezigRef.current) return;
    meerBezigRef.current = true;
    zetMeerBezig(true);
    zetMeerFout("");
    const cursor = nextCursor;
    try {
      const r = await fetch(`${apiPad}?cursor=${encodeURIComponent(cursor)}`, { cache: "no-store" });
      const data = await r.json().catch(() => ({})) as TimelineAntwoord;
      if (!r.ok) {
        zetMeerFout(foutInfo(data, isReplies ? "Oudere replies laden mislukt." : "Oudere tweets laden mislukt.").melding);
        return;
      }
      const nieuw = Array.isArray(data.posts) ? data.posts : [];
      const volgende = typeof data.nextCursor === "string" && data.nextCursor ? data.nextCursor : null;
      const bekend = new Set(postsRef.current.map(post => post.id));
      const groei = nieuw.length > bekend.size || nieuw.some(post => !bekend.has(post.id));
      zetPosts(nieuw);
      zetNextCursor(!groei && volgende === cursor ? null : volgende);
      if (typeof data.fetchedAt === "number") zetFetchedAt(data.fetchedAt);
    } catch {
      zetMeerFout("X is tijdelijk niet beschikbaar.");
    } finally {
      meerBezigRef.current = false;
      zetMeerBezig(false);
    }
  }, [nextCursor, apiPad, isReplies]);

  useEffect(() => {
    if (!nextCursor || meerBezig) return;
    const doel = sentinelRef.current;
    if (!doel) return;
    const root = doel.closest<HTMLElement>(".gskin2-context-inhoud");
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void laadMeer();
    }, { root, rootMargin: "280px 0px" });
    observer.observe(doel);
    return () => observer.disconnect();
  }, [nextCursor, meerBezig, laadMeer]);

  const reconnect = fout?.reconnectUrl || "/api/x/connect";

  function openTweet(tweet: XPost, event: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) {
    if (!documentvel) return;
    documentvel.open(event as ReactMouseEvent<HTMLElement>, {
      sleutel: `x:${tweet.id}`,
      titel: `${tweet.author.name} op X`,
      inhoud: <XTweetPreview tweet={tweet} />,
    });
  }

  return <div className="gskin-x">
    <div className="gskin-x-balk">
      <span className="gskin-x-merk" aria-label={isReplies ? "Replies" : undefined} title={isReplies ? "Replies" : undefined}>
        {isReplies ? <Reply size={13} aria-hidden /> : <><XLogo size={13} /> Following</>}
      </span>
      {fetchedAt && <span className="gskin-x-bijgewerkt">Bijgewerkt {xDatum(new Date(fetchedAt).toISOString())}</span>}
      <button type="button" className={zachtKnop} disabled={laden || verversen} onClick={() => void laad(true)}>
        <RefreshCw size={14} className={verversen ? "animate-spin" : undefined} aria-hidden />
        {verversen ? "Vernieuwen…" : "Vernieuwen"}
      </button>
    </div>

    {verversFout && <p role="status" className="gskin-x-melding">{verversFout}</p>}

    {laden && !posts.length && !fout && laadZichtbaar && (
      <p role="status" className="gskin-x-status"><Loader2 size={15} className="animate-spin" aria-hidden /> {isReplies ? "Replies laden…" : "X-timeline laden…"}</p>
    )}

    {fout && !posts.length && (
      <div className="gskin-x-leeg" role="status">
        <p>{fout.melding}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {fout.code === "not_connected" || fout.code === "not_configured" ? (
            <a href="/instellingen?socialit=x" className={koppelKnop}>Naar Instellingen → Accounts</a>
          ) : null}
          {fout.code === "needs_reconnect" || fout.code === "missing_scopes" ? (
            <a href={reconnect} className={koppelKnop}>Opnieuw verbinden</a>
          ) : null}
          {fout.code !== "not_configured" && (
            <button type="button" className={zachtKnop} onClick={() => void laad(true)}>Opnieuw proberen</button>
          )}
        </div>
      </div>
    )}

    {!laden && !fout && posts.length === 0 && (
      <div className="gskin-x-leeg">
        <p>{isReplies ? "Nog geen reacties, mentions of likes." : "Nog geen tweets in je Following Timeline."}</p>
      </div>
    )}

    {posts.length > 0 && <ul className="gskin-x-lijst">
      {posts.map(post => <li key={post.id}>
        <XTweetKaart tweet={post} bookmarked={bookmarked.has(post.retweetedTweet?.id ?? post.id)} onBookmark={wissel} onOpen={openTweet} />
      </li>)}
    </ul>}

    {meerFout && <p role="alert" className="gskin-x-actie-fout">{meerFout}</p>}
    {nextCursor && posts.length > 0 && (
      <div ref={sentinelRef} className="gskin-x-meer">
        <button type="button" className={zachtKnop} disabled={meerBezig} onClick={() => void laadMeer()}>
          {meerBezig ? (isReplies ? "Oudere replies laden…" : "Oudere tweets laden…") : (isReplies ? "Meer replies laden" : "Meer tweets laden")}
        </button>
      </div>
    )}

  </div>;
}

export function XTimeline() {
  return <XFeed bron="timeline" />;
}

export function XReplies() {
  return <XFeed bron="replies" />;
}
