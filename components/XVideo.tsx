"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { XMedia, XPost } from "@/lib/x/types";
import { isXVideoUrl } from "@/lib/x/tekst";
import {
  krijgXVideoElement, meldXVideoStatus, pauzeerAndereXVideos, registreerXVideo, wisXVideo, zetXPopoutStatus,
} from "@/lib/x-video-status";

type PiPVideo = HTMLVideoElement & {
  requestPictureInPicture?: () => Promise<unknown>;
  webkitSetPresentationMode?: (modus: string) => void;
  webkitSupportsPresentationMode?: (modus: string) => boolean;
};

type DocumentPiP = {
  requestWindow?: (opties: { width: number; height: number; disallowReturnToOpener?: boolean }) => Promise<Window>;
};

export type XVideoPopoutDoel = {
  videoId: string;
  bron: string;
  poster: string | null;
  media: XMedia;
  tweet?: XPost;
};

export function eersteXVideo(media: XMedia[], tweetId: string): XVideoPopoutDoel | null {
  for (let index = 0; index < media.length; index++) {
    const item = media[index];
    if ((item.type === "video" || item.type === "animated_gif") && isXVideoUrl(item.url)) {
      return {
        videoId: `${tweetId}:${item.mediaKey || index}`,
        bron: item.url as string,
        poster: item.previewImageUrl ?? null,
        media: item,
      };
    }
  }
  return null;
}

export async function openXVideopopout(doel: XVideoPopoutDoel): Promise<boolean> {
  const { videoId, bron, poster, media, tweet } = doel;
  const element = krijgXVideoElement(videoId);
  const start = element && Number.isFinite(element.currentTime) ? Math.floor(element.currentTime) : 0;
  const params = new URLSearchParams({
    id: videoId,
    src: bron,
    poster: poster ?? "",
    titel: `${tweet?.author.name ?? "X"} op X`,
    start: String(start),
    breedte: String(media.width || 16),
    hoogte: String(media.height || 9),
  });
  if (document.documentElement.hasAttribute("data-gskin-desktop")) {
    try {
      const antwoord = await fetch(`/native/x-video-popout?${params.toString()}`, { method: "POST" });
      if (!antwoord.ok) return false;
      zetXPopoutStatus(videoId, true);
      element?.pause();
      return true;
    } catch {
      return false;
    }
  }
  if (element) {
    const video = element as PiPVideo;
    try {
      if (typeof video.requestPictureInPicture === "function" && document.pictureInPictureEnabled) {
        await video.requestPictureInPicture();
        return true;
      }
      if (typeof video.webkitSetPresentationMode === "function" &&
          (!video.webkitSupportsPresentationMode || video.webkitSupportsPresentationMode("picture-in-picture"))) {
        video.webkitSetPresentationMode("picture-in-picture");
        return true;
      }
    } catch {}
  }
  const documentPip = (window as Window & { documentPictureInPicture?: DocumentPiP }).documentPictureInPicture;
  if (documentPip?.requestWindow) {
    try {
      const windows = /Windows/i.test(navigator.userAgent);
      const venster = await documentPip.requestWindow({ width: 480, height: 270, ...(windows ? { disallowReturnToOpener: true } : {}) });
      const doc = venster.document;
      doc.title = windows ? "" : `${tweet?.author.name ?? "X"} op X`;
      doc.body.style.cssText = "margin:0;background:#000;display:grid;place-items:center;height:100vh";
      const video = doc.createElement("video");
      video.src = bron;
      video.controls = true;
      video.autoplay = true;
      video.playsInline = true;
      if (poster) video.poster = poster;
      video.style.cssText = "display:block;width:100%;height:100%;object-fit:contain;background:#000";
      doc.body.append(video);
      if (element) element.pause();
      return true;
    } catch {}
  }
  return false;
}

export function XVideo({ videoId, bron, poster, media, tweet, groot = false, toonPopout = false }: {
  videoId: string;
  bron: string;
  poster: string | null;
  media: XMedia;
  tweet?: XPost;
  groot?: boolean;
  toonPopout?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [fout, zetFout] = useState("");

  useEffect(() => {
    const element = videoRef.current;
    if (!element) return;
    return registreerXVideo(videoId, element);
  }, [videoId]);

  useEffect(() => {
    const popout = () => {
      const element = videoRef.current;
      if (!element || element.paused || element.ended) return;
      void openXVideopopout({ videoId, bron, poster, media, tweet });
    };
    window.addEventListener("gskin2:x-video-naar-popout", popout);
    return () => window.removeEventListener("gskin2:x-video-naar-popout", popout);
  }, [videoId, bron, poster, media, tweet]);

  function bijSpelen() {
    const element = videoRef.current;
    if (!element) return;
    pauzeerAndereXVideos(videoId, element);
    meldXVideoStatus(videoId, true);
  }

  async function popout() {
    zetFout("");
    const gelukt = await openXVideopopout({ videoId, bron, poster, media, tweet });
    if (!gelukt) zetFout("Pop-out kon niet worden geopend.");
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
    {(toonPopout || fout) && <div className="gskin-x-video-acties">
      {toonPopout && <button type="button" className="gskin-x-popout-knop focus-ring" title="Pop-out" aria-label="Video in pop-out openen"
        onClick={event => { event.stopPropagation(); void popout(); }}>
        <ArrowUpRight size={15} aria-hidden />
      </button>}
      {fout && <span role="alert" className="gskin-x-video-fout">{fout}</span>}
    </div>}
  </div>;
}
