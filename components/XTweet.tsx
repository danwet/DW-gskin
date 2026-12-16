"use client";

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { ArrowUpRight, Bookmark, Heart, MessageCircle, Play, Repeat2, Share2 } from "lucide-react";
import type { XInteractie, XMedia, XPoll, XPost } from "@/lib/x/types";
import { isXVideoUrl, verwijderGeladenLinks, verwijderRtVoorvoegsel, xDatum } from "@/lib/x/tekst";
import { netteTweet } from "@/lib/schrijfregel";
import { deelXTweet, xFoutMelding } from "@/lib/x/client";
import { openXLink } from "@/lib/x/open-x";
import { XLogo } from "./XLogo";
import { useXAfbeeldingVergroten } from "./XAfbeeldingPreview";
import { eersteXVideo, openXVideopopout, XVideo, type XVideoPopoutDoel } from "./XVideo";

export function XAvatar({ tweet, size = 36 }: { tweet: XPost; size?: number }) {
  const [kapot, zetKapot] = useState(false);
  const src = tweet.author.avatarUrl;
  return <span className="gskin-x-avatar" style={{ width: size, height: size }} aria-hidden="true">
    {src && !kapot
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={src} alt="" width={size} height={size} referrerPolicy="no-referrer" loading="lazy" onError={() => zetKapot(true)} />
      : <XLogo size={Math.round(size * 0.46)} />}
  </span>;
}

function externeUrl(ruw: string): string {
  const schoon = ruw.replace(/[),.;:!?]+$/, "");
  try {
    const url = new URL(schoon);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch { return ""; }
}

export function XTweetTekst({ tekst, auteur }: { tekst: string; auteur?: string }) {
  const net = netteTweet(tekst, auteur ? { van: auteur } : undefined);
  if (!net) return null;
  const delen: ReactNode[] = [];
  const patroon = /(https?:\/\/[^\s]+|[@#][A-Za-z0-9_]+)/g;
  let vorige = 0;
  let teller = 0;
  for (const match of net.matchAll(patroon)) {
    const index = match.index ?? 0;
    if (index > vorige) delen.push(net.slice(vorige, index));
    const stuk = match[0];
    const sleutel = `x-tekst-${teller++}`;
    if (stuk.startsWith("http")) {
      const url = externeUrl(stuk);
      delen.push(url
        ? <a key={sleutel} href={url} target="_blank" rel="noopener noreferrer nofollow" onClick={event => event.stopPropagation()}>{stuk}</a>
        : stuk);
    } else if (stuk.startsWith("@")) {
      const naam = stuk.slice(1);
      delen.push(<a key={sleutel} href={`https://x.com/${encodeURIComponent(naam)}`} target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()}>{stuk}</a>);
    } else {
      const tag = stuk.slice(1);
      delen.push(<a key={sleutel} href={`https://x.com/hashtag/${encodeURIComponent(tag)}`} target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()}>{stuk}</a>);
    }
    vorige = index + stuk.length;
  }
  if (vorige < net.length) delen.push(net.slice(vorige));
  return <p className="gskin-x-tekst">{delen.length ? delen : net}</p>;
}

type AfbeeldingOpen = (media: XMedia, event: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => void;

function MediaItem({ media, tweet, videoId, groot = false, toonPopout = false, onOpenAfbeelding }: {
  media: XMedia;
  tweet?: XPost;
  videoId: string;
  groot?: boolean;
  toonPopout?: boolean;
  onOpenAfbeelding?: AfbeeldingOpen;
}) {
  const videoBron = isXVideoUrl(media.url) ? media.url : null;
  const poster = media.previewImageUrl ?? (videoBron ? null : media.url);
  if (media.type === "video" || media.type === "animated_gif") {
    if (videoBron) {
      return <XVideo videoId={videoId} bron={videoBron} poster={poster} media={media} tweet={tweet} groot={groot} toonPopout={toonPopout} />;
    }
    if (poster) {
      const open = (event: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => {
        event.stopPropagation();
        onOpenAfbeelding?.(media, event);
      };
      return <span className={`gskin-x-media-item is-poster${groot ? " is-groot" : ""}`}
        role={onOpenAfbeelding ? "button" : undefined}
        tabIndex={onOpenAfbeelding ? 0 : undefined}
        aria-label={onOpenAfbeelding ? (media.altText || "Afbeelding groot bekijken") : undefined}
        title={onOpenAfbeelding ? "Afbeelding groot bekijken" : undefined}
        onClick={onOpenAfbeelding ? open : undefined}
        onKeyDown={onOpenAfbeelding ? event => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            open(event);
          }
        } : undefined}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={poster} alt={media.altText || ""} loading="lazy" referrerPolicy="no-referrer" />
        <span className="gskin-x-play" aria-hidden="true"><Play size={22} fill="currentColor" /></span>
      </span>;
    }
    return null;
  }
  const src = media.url ?? media.previewImageUrl;
  if (!src) return null;
  const open = (event: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    onOpenAfbeelding?.(media, event);
  };
  return <span className={`gskin-x-media-item is-foto${groot ? " is-groot" : ""}`}
    role={onOpenAfbeelding ? "button" : undefined}
    tabIndex={onOpenAfbeelding ? 0 : undefined}
    aria-label={onOpenAfbeelding ? (media.altText || "Afbeelding groot bekijken") : undefined}
    title={onOpenAfbeelding ? "Afbeelding groot bekijken" : undefined}
    onClick={onOpenAfbeelding ? open : undefined}
    onKeyDown={onOpenAfbeelding ? event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open(event);
      }
    } : undefined}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={src} alt={media.altText || "Afbeelding in tweet"} loading="lazy" referrerPolicy="no-referrer" />
  </span>;
}

export function XTweetMedia({ media, tweet, groot = false, toonPopout = false }: { media: XMedia[]; tweet?: XPost; groot?: boolean; toonPopout?: boolean }) {
  const vergroot = useXAfbeeldingVergroten();
  if (!media.length) return null;
  const openAfbeelding: AfbeeldingOpen | undefined = vergroot && tweet ? (item, event) => {
    event.stopPropagation();
    vergroot(item, tweet);
  } : undefined;
  return <div className={`gskin-x-media gskin-x-media--${Math.min(media.length, 4)}${groot ? " is-groot" : ""}`}>
    {media.slice(0, 4).map((item, index) => <MediaItem
      key={item.mediaKey || `${item.url ?? item.previewImageUrl}-${index}`}
      media={item} tweet={tweet} videoId={`${tweet?.id ?? "x"}:${item.mediaKey || index}`}
      groot={groot} toonPopout={toonPopout} onOpenAfbeelding={openAfbeelding} />)}
  </div>;
}

export function XPollWeergave({ poll, auteur }: { poll: XPoll | null; auteur?: string }) {
  if (!poll || !poll.options.length) return null;
  const totaal = Math.max(poll.totalVotes, poll.options.reduce((som, optie) => som + optie.votes, 0), 1);
  const hoogste = Math.max(...poll.options.map(optie => optie.votes));
  return <div className="gskin-x-poll" onClick={event => event.stopPropagation()}>
    {poll.options.map(optie => {
      const procent = Math.round((optie.votes / totaal) * 100);
      const label = netteTweet(optie.label, auteur ? { van: auteur } : undefined);
      return <div key={`${optie.position}-${optie.label}`} className="gskin-x-poll-optie" data-leidt={optie.votes === hoogste && hoogste > 0}>
        <span className="gskin-x-poll-vulling" style={{ width: `${procent}%` }} aria-hidden="true" />
        <span className="gskin-x-poll-label">{label}</span>
        <span className="gskin-x-poll-procent">{procent}%</span>
      </div>;
    })}
    <p className="gskin-x-poll-voet">
      {poll.totalVotes.toLocaleString("nl-NL")} stemmen{poll.votingStatus === "closed" ? " · gesloten" : ""}
    </p>
  </div>;
}

function getalKort(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(".", ",").replace(",0", "")} mln`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(".", ",").replace(",0", "")}k`;
  return String(n);
}

export function XTweetActies({ tweet, bookmarked, onBookmark, onReply, openUrl, onOpenExtern, popout, compact = false }: {
  tweet: XPost;
  bookmarked: boolean;
  onBookmark: (tweet: XPost, bewaren: boolean) => Promise<{ ok: boolean; error?: string }>;
  onReply?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  openUrl?: string;
  onOpenExtern?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  popout?: XVideoPopoutDoel;
  compact?: boolean;
}) {
  const [geliked, zetGeliked] = useState(false);
  const [likeAantal, zetLikeAantal] = useState(tweet.likes);
  const [likeBezig, zetLikeBezig] = useState(false);
  const [gerepost, zetGerepost] = useState(false);
  const [repostAantal, zetRepostAantal] = useState(tweet.reposts);
  const [repostBezig, zetRepostBezig] = useState(false);
  const [bookmarkBezig, zetBookmarkBezig] = useState(false);
  const [deelBezig, zetDeelBezig] = useState(false);
  const [deelStatus, zetDeelStatus] = useState("");
  const [fout, zetFout] = useState("");
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!deelStatus) return;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => zetDeelStatus(""), 2400);
    return () => { if (timer.current) window.clearTimeout(timer.current); };
  }, [deelStatus]);

  async function like() {
    if (likeBezig) return;
    const nieuw = !geliked;
    const oud = likeAantal;
    zetGeliked(nieuw);
    zetLikeAantal(Math.max(0, oud + (nieuw ? 1 : -1)));
    zetLikeBezig(true);
    zetFout("");
    try {
      const r = await fetch(`/api/x/tweets/${tweet.id}/actie`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actie: nieuw ? "like" : "unlike" }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(xFoutMelding(data, "Liken mislukt."));
    } catch (error) {
      zetGeliked(!nieuw);
      zetLikeAantal(oud);
      zetFout(error instanceof Error ? error.message : "Liken mislukt.");
    } finally {
      zetLikeBezig(false);
    }
  }

  async function repost() {
    if (repostBezig) return;
    const nieuw = !gerepost;
    const oud = repostAantal;
    zetGerepost(nieuw);
    zetRepostAantal(Math.max(0, oud + (nieuw ? 1 : -1)));
    zetRepostBezig(true);
    zetFout("");
    try {
      const r = await fetch(`/api/x/tweets/${tweet.id}/actie`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actie: nieuw ? "repost" : "unrepost" }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(xFoutMelding(data, nieuw ? "Reposten mislukt." : "Repost ongedaan maken mislukt."));
    } catch (error) {
      zetGerepost(!nieuw);
      zetRepostAantal(oud);
      zetFout(error instanceof Error ? error.message : "Reposten mislukt.");
    } finally {
      zetRepostBezig(false);
    }
  }

  async function bookmark() {
    if (bookmarkBezig) return;
    zetBookmarkBezig(true);
    zetFout("");
    const resultaat = await onBookmark(tweet, !bookmarked).catch(() => ({ ok: false, error: "Bewaren mislukt." }));
    if (!resultaat.ok) zetFout(resultaat.error || "Bewaren mislukt.");
    zetBookmarkBezig(false);
  }

  async function deel() {
    if (deelBezig) return;
    zetDeelBezig(true);
    zetFout("");
    const status = await deelXTweet(tweet);
    if (status === "gedeeld") zetDeelStatus("Gedeeld.");
    else if (status === "gekopieerd") zetDeelStatus("Link gekopieerd.");
    else if (status === "fout") zetFout("Delen mislukt.");
    zetDeelBezig(false);
  }

  return <div className="gskin-x-acties-wrap">
    <div className={`gskin-x-acties${compact ? " is-compact" : ""}`} onClick={event => event.stopPropagation()}>
      <button type="button" className="gskin-x-actie focus-ring" aria-label="Reageren" title="Reageren" onClick={event => onReply?.(event)}>
        <MessageCircle size={16} aria-hidden /><span>{getalKort(tweet.replies)}</span>
      </button>
      <button type="button" className="gskin-x-actie focus-ring" data-aan={gerepost} aria-label={gerepost ? "Repost ongedaan maken" : "Reposten"}
        title={gerepost ? "Repost ongedaan maken" : "Reposten"} aria-pressed={gerepost} disabled={repostBezig} onClick={() => void repost()}>
        <Repeat2 size={17} aria-hidden /><span>{getalKort(repostAantal)}</span>
      </button>
      <button type="button" className="gskin-x-actie gskin-x-like focus-ring" data-aan={geliked} aria-label={geliked ? "Like verwijderen" : "Liken"}
        title={geliked ? "Like verwijderen" : "Liken"} aria-pressed={geliked} disabled={likeBezig} onClick={() => void like()}>
        <Heart size={16} fill={geliked ? "currentColor" : "none"} aria-hidden /><span>{getalKort(likeAantal)}</span>
      </button>
      <button type="button" className="gskin-x-actie focus-ring" data-aan={bookmarked} aria-label={bookmarked ? "Uit bewaarden verwijderen" : "Bewaren"}
        title={bookmarked ? "Uit bewaarden verwijderen" : "Bewaren"} aria-pressed={bookmarked} disabled={bookmarkBezig} onClick={() => void bookmark()}>
        <Bookmark size={16} fill={bookmarked ? "currentColor" : "none"} aria-hidden />
      </button>
      <button type="button" className="gskin-x-actie focus-ring" aria-label="Delen" title="Delen" disabled={deelBezig} onClick={() => void deel()}>
        <Share2 size={16} aria-hidden />
      </button>
      {openUrl && (onOpenExtern
        ? <button type="button" className="gskin-x-actie gskin-x-actie-open focus-ring"
            aria-label="Openen op X" title="Openen op X" onClick={event => { event.stopPropagation(); onOpenExtern(event); }}>
            <XLogo size={15} />
          </button>
        : <a className="gskin-x-actie gskin-x-actie-open focus-ring" href={openUrl} target="_blank" rel="noopener noreferrer"
            aria-label="Openen op X" title="Openen op X" onClick={event => { event.stopPropagation(); openXLink(event, openUrl); }}><XLogo size={15} /></a>)}
      {popout && <button type="button" className="gskin-x-actie gskin-x-actie-popout focus-ring" aria-label="Pop-out" title="Pop-out"
        onClick={event => { event.stopPropagation(); void openXVideopopout(popout); }}>
        <ArrowUpRight size={16} aria-hidden />
      </button>}
      {deelStatus && <span role="status" className="gskin-x-actie-status">{deelStatus}</span>}
    </div>
    {fout && <p role="alert" className="gskin-x-actie-fout">{fout}</p>}
  </div>;
}

export type XOpenHandler = (tweet: XPost, event: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => void;

export function XQuotedTweet({ tweet, onOpen, stripRt = false }: {
  tweet?: XPost | null;
  onOpen?: XOpenHandler;
  stripRt?: boolean;
}) {
  if (!tweet) return null;
  const open = (event: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    onOpen?.(tweet, event);
  };
  const kaartTekst = stripRt
    ? verwijderGeladenLinks(verwijderRtVoorvoegsel(tweet.text), { media: tweet.media.length, quoted: Boolean(tweet.quotedTweet || tweet.quotedId) })
    : tweet.text;
  return <div className="gskin-x-quote" role={onOpen ? "button" : undefined} tabIndex={onOpen ? 0 : undefined}
    aria-label={onOpen ? `Geciteerde tweet van ${tweet.author.name} openen` : undefined}
    onClick={onOpen ? open : undefined}
    onKeyDown={onOpen ? event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open(event);
      }
    } : undefined}>
    <header className="gskin-x-kop is-compact">
      <XAvatar tweet={tweet} size={22} />
      <span className="gskin-x-auteur">
        <strong>{tweet.author.name}</strong>
        <span>@{tweet.author.username || "onbekend"}{tweet.createdAt ? ` · ${xDatum(tweet.createdAt)}` : ""}</span>
      </span>
    </header>
    {kaartTekst && <XTweetTekst tekst={kaartTekst} auteur={tweet.author.name} />}
    <XTweetMedia media={tweet.media} tweet={tweet} />
    <XPollWeergave poll={tweet.poll} auteur={tweet.author.name} />
  </div>;
}

function gelikedTekst(interactie: XInteractie) {
  const zichtbaar = interactie.likers.slice(0, 2).map(liker =>
    liker.name && liker.name !== `@${liker.username}` && liker.username
      ? `${liker.name} (@${liker.username})`
      : liker.username ? `@${liker.username}` : liker.name);
  const rest = Math.max(0, interactie.totaal - zichtbaar.length);
  return `Geliked door ${zichtbaar.join(", ")}${rest > 0 ? ` en ${rest} ${rest === 1 ? "ander" : "anderen"}` : ""}`;
}

export function XTweetKaart({ tweet, bookmarked, onBookmark, onOpen }: {
  tweet: XPost;
  bookmarked: boolean;
  onBookmark: (tweet: XPost, bewaren: boolean) => Promise<{ ok: boolean; error?: string }>;
  onOpen: XOpenHandler;
}) {
  const weergave = tweet.retweetedTweet ?? tweet;
  const isRepost = Boolean(tweet.retweetedTweet) || tweet.kind === "repost" || Boolean(tweet.repostedId) || /^RT @[A-Za-z0-9_]{1,15}:/i.test(tweet.text);
  const kaartTekst = verwijderGeladenLinks(
    tweet.retweetedTweet ? weergave.text : verwijderRtVoorvoegsel(weergave.text),
    { media: weergave.media.length, quoted: Boolean(weergave.quotedTweet || weergave.quotedId) },
  );
  const popout = eersteXVideo(weergave.media, weergave.id);
  return <article className="gskin2-uitklapper gskin-x-kaart">
    {isRepost && <p className="gskin-x-repost"><Repeat2 size={13} aria-hidden /> Gerepost{tweet.author.username ? ` door @${tweet.author.username}` : ""}</p>}
    {tweet.interactie?.soort === "like" && tweet.interactie.likers.length > 0 && (
      <p className="gskin-x-repost"><Heart size={13} fill="currentColor" aria-hidden /> {gelikedTekst(tweet.interactie)}</p>
    )}
    <div className="gskin-x-open" role="button" tabIndex={0}
      aria-label={`Tweet van ${weergave.author.name} openen`}
      onClick={event => {
        const doel = event.target as Element | null;
        if (doel?.closest("a,video,button,input,textarea,select,[data-x-stop]")) return;
        onOpen(weergave, event);
      }}
      onKeyDown={event => {
        if (event.key === "Enter" || event.key === " ") {
          const doel = event.target as Element | null;
          if (doel?.closest("a,video,button,input,textarea,select,[data-x-stop]")) return;
          event.preventDefault();
          onOpen(weergave, event);
        }
      }}>
      <header className="gskin-x-kop">
        <XAvatar tweet={weergave} />
        <span className="gskin-x-auteur">
          <strong>{weergave.author.name}</strong>
          <span>@{weergave.author.username || "onbekend"}{weergave.createdAt ? ` · ${xDatum(weergave.createdAt)}` : ""}</span>
        </span>
        <a className="gskin-x-open-x focus-ring" href={weergave.url} target="_blank" rel="noopener noreferrer"
          aria-label="Openen op X" title="Openen op X" onClick={event => { event.stopPropagation(); openXLink(event, weergave.url); }}>
          <XLogo size={13} />
        </a>
      </header>
      {kaartTekst && <XTweetTekst tekst={kaartTekst} auteur={weergave.author.name} />}
      <XTweetMedia media={weergave.media} tweet={weergave} />
      <XPollWeergave poll={weergave.poll} auteur={weergave.author.name} />
      <XQuotedTweet tweet={weergave.quotedTweet} onOpen={onOpen} stripRt />
    </div>
    <XTweetActies tweet={weergave} bookmarked={bookmarked} onBookmark={onBookmark} onReply={event => onOpen(weergave, event)}
      popout={popout ? { ...popout, tweet: weergave } : undefined} />
  </article>;
}
