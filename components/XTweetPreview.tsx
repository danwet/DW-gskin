"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Modal } from "@/components/kit/modal";
import { bouwXConversatie, type XConversatieKnoop } from "@/lib/x/conversatie";
import { xFoutMelding } from "@/lib/x/client";
import { X_MAX_TEKST, xDatum, xTekstLengte } from "@/lib/x/tekst";
import type { XPost } from "@/lib/x/types";
import { XAvatar, XTweetActies, XTweetMedia, XTweetTekst, XPollWeergave } from "./XTweet";
import { XLogo } from "./XLogo";

type FoutInfo = { melding: string; code?: string; reconnectUrl?: string };

function foutInfo(data: unknown, terugval = "Reacties konden niet worden geladen."): FoutInfo {
  const raw = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {};
  return {
    melding: xFoutMelding(data, terugval),
    code: typeof raw.code === "string" ? raw.code : undefined,
    reconnectUrl: typeof raw.reconnectUrl === "string" ? raw.reconnectUrl : undefined,
  };
}

function nieuweIdempotentie(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `x-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function XAntwoordVeld({
  rootId, replyToId, doelUsername, onGeplaatst, onAnnuleer, compact = false,
}: {
  rootId: string;
  replyToId: string;
  doelUsername?: string;
  onGeplaatst: (reply: XPost) => void;
  onAnnuleer?: () => void;
  compact?: boolean;
}) {
  const voorgevuld = doelUsername ? `@${doelUsername} ` : "";
  const [tekst, zetTekst] = useState(voorgevuld);
  const [bezig, zetBezig] = useState(false);
  const [fout, zetFout] = useState("");
  const [status, zetStatus] = useState("");
  const idempotentie = useRef<string | null>(null);
  const lengte = xTekstLengte(tekst);
  const teLang = lengte > X_MAX_TEKST;
  const leeg = !tekst.trim();

  async function plaats(event: FormEvent) {
    event.preventDefault();
    if (bezig || leeg || teLang) return;
    zetBezig(true);
    zetFout("");
    zetStatus("");
    if (!idempotentie.current) idempotentie.current = nieuweIdempotentie();
    try {
      const r = await fetch(`/api/x/tweets/${rootId}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: tekst.trim(), replyToId, idempotencyKey: idempotentie.current }),
      });
      const data = await r.json().catch(() => ({})) as { reply?: XPost } & Record<string, unknown>;
      if (!r.ok || !data.reply) throw new Error(xFoutMelding(data, "Reactie plaatsen mislukt."));
      onGeplaatst(data.reply);
      zetTekst("");
      idempotentie.current = null;
      zetStatus("Reactie geplaatst.");
    } catch (error) {
      zetFout(error instanceof Error ? error.message : "Reactie plaatsen mislukt.");
    } finally {
      zetBezig(false);
    }
  }

  return <form className={`gskin-x-antwoordveld${compact ? " is-compact" : ""}`} onSubmit={plaats}>
    {compact && doelUsername && <p className="gskin-x-antwoord-aan">Antwoord aan @{doelUsername}</p>}
    <textarea
      value={tekst}
      onChange={event => { zetTekst(event.target.value); idempotentie.current = null; zetStatus(""); zetFout(""); }}
      placeholder="Schrijf een reactie..."
      rows={compact ? 2 : 3}
      aria-label={compact && doelUsername ? `Schrijf een reactie op @${doelUsername}` : "Schrijf een reactie"}
      autoFocus={compact}
      disabled={bezig}
      className="gskin-x-invoer"
    />
    <div className="gskin-x-antwoord-rij">
      <span className={`gskin-x-teller${teLang ? " is-fout" : ""}`} aria-live="polite">{lengte}/{X_MAX_TEKST}</span>
      <div className="flex items-center gap-2">
        {compact && onAnnuleer && (
          <button type="button" className="glass-chip focus-ring rounded-full px-3 py-1.5 text-[13px]" disabled={bezig} onClick={onAnnuleer}>Annuleren</button>
        )}
        <button type="submit" className="focus-ring rounded-full bg-[var(--blue)] px-4 py-1.5 text-[13px] font-semibold text-white disabled:opacity-50"
          disabled={bezig || leeg || teLang}>
          {bezig ? "Plaatsen…" : "Plaatsen"}
        </button>
      </div>
    </div>
    {status && <p role="status" className="gskin-x-antwoord-status">{status}</p>}
    {fout && <p role="alert" className="gskin-x-actie-fout">{fout}</p>}
  </form>;
}

function XReactieKnoop({
  knoop, diepte, rootId, ouders, antwoordOpen, zetAntwoordOpen, onGeplaatst, bookmarks, onBookmark,
}: {
  knoop: XConversatieKnoop;
  diepte: number;
  rootId: string;
  ouders: Map<string, XPost>;
  antwoordOpen: string | null;
  zetAntwoordOpen: (id: string | null) => void;
  onGeplaatst: (reply: XPost) => void;
  bookmarks: Set<string>;
  onBookmark: (tweet: XPost, bewaren: boolean) => Promise<{ ok: boolean; error?: string }>;
}) {
  const tweet = knoop.tweet;
  const ouder = tweet.replyToId && tweet.replyToId !== rootId ? ouders.get(tweet.replyToId) : undefined;
  const open = antwoordOpen === tweet.id;
  return <div className={`gskin-x-reactiviteit${diepte > 0 ? " is-genest" : ""}`} style={{ marginLeft: Math.min(diepte, 5) * 16 }}>
    <article className="gskin-x-reactie">
      <XAvatar tweet={tweet} size={30} />
      <div className="gskin-x-reactie-inhoud">
        <header className="gskin-x-kop is-compact">
          <span className="gskin-x-auteur">
            <strong>{tweet.author.name}</strong>
            <span>@{tweet.author.username || "onbekend"}{tweet.createdAt ? ` · ${xDatum(tweet.createdAt)}` : ""}</span>
          </span>
        </header>
        {ouder && <p className="gskin-x-antwoord-op">Antwoord op @{ouder.author.username || "onbekend"}</p>}
        <XTweetTekst tekst={tweet.text} />
        <XTweetMedia media={tweet.media} />
        <XPollWeergave poll={tweet.poll} />
        <XTweetActies tweet={tweet} bookmarked={bookmarks.has(tweet.id)} onBookmark={onBookmark} compact
          onReply={() => zetAntwoordOpen(open ? null : tweet.id)} />
        {open && <XAntwoordVeld rootId={rootId} replyToId={tweet.id} doelUsername={tweet.author.username}
          onGeplaatst={onGeplaatst} onAnnuleer={() => zetAntwoordOpen(null)} compact />}
      </div>
    </article>
    {knoop.kinderen.map(kind => <XReactieKnoop key={kind.tweet.id} knoop={kind} diepte={diepte + 1} rootId={rootId}
      ouders={ouders} antwoordOpen={antwoordOpen} zetAntwoordOpen={zetAntwoordOpen} onGeplaatst={onGeplaatst}
      bookmarks={bookmarks} onBookmark={onBookmark} />)}
  </div>;
}

export function XTweetPreview({
  tweet, onClose, bookmarks, onBookmark,
}: {
  tweet: XPost;
  onClose: () => void;
  bookmarks: Set<string>;
  onBookmark: (tweet: XPost, bewaren: boolean) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [post, zetPost] = useState<XPost>(tweet);
  const [tweetFout, zetTweetFout] = useState<FoutInfo | null>(null);
  const [nietBeschikbaar, zetNietBeschikbaar] = useState(false);
  const [replies, zetReplies] = useState<XPost[]>([]);
  const [nextCursor, zetNextCursor] = useState<string | null>(null);
  const [repliesLaden, zetRepliesLaden] = useState(true);
  const [meerBezig, zetMeerBezig] = useState(false);
  const [repliesFout, zetRepliesFout] = useState<FoutInfo | null>(null);
  const [meerFout, zetMeerFout] = useState<FoutInfo | null>(null);
  const [antwoordOpen, zetAntwoordOpen] = useState<string | null>(null);
  const [succes, zetSucces] = useState("");
  const rootComposer = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!succes) return;
    const timer = window.setTimeout(() => zetSucces(""), 3200);
    return () => window.clearTimeout(timer);
  }, [succes]);

  const laadTweet = useCallback(() => {
    let actief = true;
    zetTweetFout(null);
    zetNietBeschikbaar(false);
    fetch(`/api/x/tweets/${encodeURIComponent(tweet.id)}`, { cache: "no-store" })
      .then(async r => {
        const data = await r.json().catch(() => ({})) as { tweet?: XPost } & Record<string, unknown>;
        if (!actief) return;
        if (r.ok && data.tweet) { zetPost(data.tweet); return; }
        const info = foutInfo(data, "Tweet kon niet worden opgehaald.");
        if (info.code === "not_found") { zetNietBeschikbaar(true); return; }
        zetTweetFout(info);
      })
      .catch(() => { if (actief) zetTweetFout({ melding: "X is tijdelijk niet beschikbaar." }); });
    return () => { actief = false; };
  }, [tweet.id]);

  const laadReplies = useCallback(() => {
    let actief = true;
    zetRepliesLaden(true);
    zetRepliesFout(null);
    zetMeerFout(null);
    fetch(`/api/x/tweets/${encodeURIComponent(tweet.id)}/replies`, { cache: "no-store" })
      .then(async r => {
        const data = await r.json().catch(() => ({})) as { replies?: XPost[]; nextCursor?: string | null } & Record<string, unknown>;
        if (!actief) return;
        if (!r.ok) {
          zetRepliesFout(foutInfo(data, "Reacties konden niet worden geladen."));
          zetReplies([]);
          zetNextCursor(null);
          return;
        }
        zetReplies(Array.isArray(data.replies) ? data.replies : []);
        zetNextCursor(typeof data.nextCursor === "string" && data.nextCursor ? data.nextCursor : null);
      })
      .catch(() => { if (actief) zetRepliesFout({ melding: "X is tijdelijk niet beschikbaar." }); })
      .finally(() => { if (actief) zetRepliesLaden(false); });
    return () => { actief = false; };
  }, [tweet.id]);

  useEffect(() => laadTweet(), [laadTweet]);
  useEffect(() => laadReplies(), [laadReplies]);

  async function laadMeer() {
    if (!nextCursor || meerBezig) return;
    zetMeerBezig(true);
    zetMeerFout(null);
    const cursor = nextCursor;
    try {
      const r = await fetch(`/api/x/tweets/${encodeURIComponent(tweet.id)}/replies?cursor=${encodeURIComponent(cursor)}`, { cache: "no-store" });
      const data = await r.json().catch(() => ({})) as { replies?: XPost[]; nextCursor?: string | null } & Record<string, unknown>;
      if (!r.ok) {
        zetMeerFout(foutInfo(data, "Meer reacties laden mislukt."));
        return;
      }
      const nieuw = Array.isArray(data.replies) ? data.replies : [];
      const volgende = typeof data.nextCursor === "string" && data.nextCursor ? data.nextCursor : null;
      zetReplies(huidig => {
        const bekend = new Set(huidig.map(item => item.id));
        const toevoeging = nieuw.filter(item => !bekend.has(item.id));
        if (!toevoeging.length && volgende === cursor) zetNextCursor(null);
        else zetNextCursor(volgende);
        return [...huidig, ...toevoeging];
      });
    } catch {
      zetMeerFout({ melding: "X is tijdelijk niet beschikbaar." });
    } finally {
      zetMeerBezig(false);
    }
  }

  const ouders = useMemo(() => {
    const map = new Map<string, XPost>();
    map.set(post.id, post);
    for (const reply of replies) map.set(reply.id, reply);
    return map;
  }, [post, replies]);
  const boom = useMemo(() => bouwXConversatie(post, replies), [post, replies]);

  function opGeplaatst(reply: XPost) {
    zetReplies(huidig => {
      const zonder = huidig.filter(item => item.id !== reply.id);
      return [...zonder, reply];
    });
    zetPost(huidig => ({ ...huidig, replies: huidig.replies + 1 }));
    zetAntwoordOpen(null);
    zetSucces("Reactie geplaatst.");
  }

  function nieuwePoging() {
    laadTweet();
    laadReplies();
  }

  const xLink = <a href={post.url} target="_blank" rel="noopener noreferrer" className="glass-chip focus-ring inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[13px] font-medium text-[var(--ink)] no-underline">
    <XLogo size={13} /> Openen op X
  </a>;

  return <Modal open onOpenChange={open => { if (!open) onClose(); }} title="" vastHoogte inhoudKlasse="px-4">
    <div className="gskin-x-preview">
      {nietBeschikbaar ? (
        <div className="gskin-x-leeg">
          <p>Deze tweet is verwijderd of niet meer beschikbaar.</p>
          {xLink}
        </div>
      ) : <>
        {tweetFout && <p role="status" className="gskin-x-melding">{tweetFout.melding} {xLink}</p>}
        <article className="gskin-x-preview-hoofd">
          {(post.kind === "repost" || post.repostedId) && <p className="gskin-x-repost"><RefreshCw size={13} aria-hidden /> Gerepost</p>}
          <header className="gskin-x-kop">
            <XAvatar tweet={post} size={42} />
            <span className="gskin-x-auteur">
              <strong>{post.author.name}</strong>
              <span>@{post.author.username || "onbekend"}{post.createdAt ? ` · ${xDatum(post.createdAt, true)}` : ""}</span>
            </span>
          </header>
          <XTweetTekst tekst={post.text} />
          <XTweetMedia media={post.media} groot />
          <XPollWeergave poll={post.poll} />
          <div className="gskin-x-preview-acties">
            <XTweetActies tweet={post} bookmarked={bookmarks.has(post.id)} onBookmark={onBookmark}
              onReply={() => rootComposer.current?.querySelector("textarea")?.focus()} />
            {xLink}
          </div>
        </article>

        <div ref={rootComposer} className="gskin-x-reactie-blok">
          <XAntwoordVeld rootId={post.id} replyToId={post.id} onGeplaatst={opGeplaatst} />
          {succes && <p role="status" className="gskin-x-antwoord-status">{succes}</p>}
        </div>

        <section className="gskin-x-conversatie" aria-label="Reacties">
          <div className="gskin-x-conversatie-kop">
            <h3>Reacties</h3>
            <span>{replies.length ? `${replies.length} geladen` : ""}</span>
          </div>
          {repliesLaden && <p role="status" className="gskin-x-status"><Loader2 size={15} className="animate-spin" aria-hidden /> Reacties laden…</p>}
          {repliesFout && <div role="alert" className="gskin-x-fout">
            <p>{repliesFout.melding}</p>
            <div className="flex flex-wrap items-center gap-2">
              {repliesFout.code === "needs_reconnect" || repliesFout.code === "missing_scopes" ? (
                <a href={repliesFout.reconnectUrl || "/api/x/connect"} className="glass-chip focus-ring rounded-full px-3 py-1.5 text-[13px] font-medium text-[var(--ink)] no-underline">Opnieuw verbinden</a>
              ) : (
                <button type="button" className="glass-chip focus-ring rounded-full px-3 py-1.5 text-[13px] font-medium text-[var(--ink)]" onClick={nieuwePoging}>Opnieuw proberen</button>
              )}
              {xLink}
            </div>
          </div>}
          {!repliesLaden && !repliesFout && replies.length === 0 && (
            <p className="gskin-x-status">Geen reacties beschikbaar.</p>
          )}
          {!repliesLaden && !repliesFout && boom.length > 0 && (
            <div className="gskin-x-boom">
              {boom.map(knoop => <XReactieKnoop key={knoop.tweet.id} knoop={knoop} diepte={0} rootId={post.id}
                ouders={ouders} antwoordOpen={antwoordOpen} zetAntwoordOpen={zetAntwoordOpen}
                onGeplaatst={opGeplaatst} bookmarks={bookmarks} onBookmark={onBookmark} />)}
            </div>
          )}
          {meerFout && <p role="alert" className="gskin-x-actie-fout">{meerFout.melding} {xLink}</p>}
          {nextCursor && !repliesLaden && !repliesFout && (
            <button type="button" className="glass-chip focus-ring mx-auto mt-2 inline-flex rounded-full px-4 py-2 text-[13px] font-medium text-[var(--ink)]"
              disabled={meerBezig} onClick={() => void laadMeer()}>
              {meerBezig ? "Laden…" : "Meer reacties laden"}
            </button>
          )}
          {repliesFout && !repliesLaden && (
            <div className="mt-2">{xLink}</div>
          )}
        </section>
      </>}
    </div>
  </Modal>;
}
