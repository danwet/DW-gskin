"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { XMedia, XPost } from "@/lib/x/types";
import {
  meldXVideoStatus, pauzeerAndereXVideos, registreerXVideo, wisXVideo, zetXPopoutStatus,
} from "@/lib/x-video-status";

type PiPVideo = HTMLVideoElement & {
  requestPictureInPicture?: () => Promise<unknown>;
  webkitSetPresentationMode?: (modus: string) => void;
  webkitSupportsPresentationMode?: (modus: string) => boolean;
};

export function XVideo({ videoId, bron, poster, media, tweet, groot = false }: {
  videoId: string;
  bron: string;
  poster: string | null;
  media: XMedia;
  tweet?: XPost;
  groot?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [fout, zetFout] = useState("");

  useEffect(() => {
    const element = videoRef.current;
    if (!element) return;
    return registreerXVideo(videoId, element);
  }, [videoId]);

  function bijSpelen() {
    const element = videoRef.current;
    if (!element) return;
    pauzeerAndereXVideos(videoId, element);
    meldXVideoStatus(videoId, true);
  }

  async function popout() {
    const element = videoRef.current;
    if (!element) return;
    zetFout("");
    const params = new URLSearchParams({
      id: videoId,
      src: bron,
      poster: poster ?? "",
      titel: `${tweet?.author.name ?? "X"} op X`,
      start: String(Math.floor(Number.isFinite(element.currentTime) ? element.currentTime : 0)),
      breedte: String(media.width || 16),
      hoogte: String(media.height || 9),
    });
    if (document.documentElement.hasAttribute("data-gskin-desktop")) {
      try {
        const antwoord = await fetch(`/native/x-video-popout?${params.toString()}`, { method: "POST" });
        if (!antwoord.ok) throw new Error();
        zetXPopoutStatus(videoId, true);
        element.pause();
      } catch {
        zetFout("Pop-out kon niet worden geopend.");
      }
      return;
    }
    const video = element as PiPVideo;
    try {
      if (typeof video.requestPictureInPicture === "function" && document.pictureInPictureEnabled) {
        await video.requestPictureInPicture();
        return;
      }
      if (typeof video.webkitSetPresentationMode === "function" &&
          (!video.webkitSupportsPresentationMode || video.webkitSupportsPresentationMode("picture-in-picture"))) {
        video.webkitSetPresentationMode("picture-in-picture");
        return;
      }
    } catch {}
    const doel = new URL(`/api/x/video-popout?${params.toString()}`, window.location.origin).href;
    const venster = window.open(doel, "_blank", "popup,width=560,height=315");
    if (!venster) zetFout("Pop-out kon niet worden geopend.");
  }

  return <div className={`gskin-x-video-item${groot ? " is-groot" : ""}`}>
    <video
      ref={videoRef}
      className="gskin-x-video-speler"
      controls
      playsInline
      muted={media.type === "animated_gif"}
      loop={media.type === "animated_gif"}
      autoPlay={media.type === "animated_gif"}
      preload="metadata"
      poster={poster ?? undefined}
      aria-label={media.altText || "Video in tweet"}
      onClick={event => event.stopPropagation()}
      onPlay={bijSpelen}
      onPause={() => meldXVideoStatus(videoId, false)}
      onEnded={() => { meldXVideoStatus(videoId, false); wisXVideo(videoId); }}
    >
      <source src={bron} />
    </video>
    <div className="gskin-x-video-acties">
      <button type="button" className="gskin-x-popout-knop focus-ring" title="Pop-out" aria-label="Video in pop-out openen"
        onClick={event => { event.stopPropagation(); void popout(); }}>
        <ArrowUpRight size={13} aria-hidden /> Pop-out
      </button>
      {fout && <span role="alert" className="gskin-x-video-fout">{fout}</span>}
    </div>
  </div>;
}
