"use client";

import { useCallback, useEffect, useState } from "react";
import { X_BOOKMARKS_GEWIJZIGD, wisselXBookmarkApi } from "@/lib/x/client";
import type { XBookmark, XPost } from "@/lib/x/types";

export function useXBookmarks() {
  const [bookmarks, zetBookmarks] = useState<XBookmark[]>([]);
  const [geladen, zetGeladen] = useState(false);

  const laad = useCallback(async () => {
    try {
      const r = await fetch("/api/x/bookmarks", { cache: "no-store" });
      if (!r.ok) return;
      const data = await r.json() as { items?: XBookmark[] };
      if (Array.isArray(data.items)) zetBookmarks(data.items);
    } catch {
      // De timeline blijft bruikbaar zonder de bookmarklijst.
    } finally {
      zetGeladen(true);
    }
  }, []);

  useEffect(() => {
    void laad();
    const bijgewerkt = () => void laad();
    window.addEventListener(X_BOOKMARKS_GEWIJZIGD, bijgewerkt);
    window.addEventListener("focus", bijgewerkt);
    return () => {
      window.removeEventListener(X_BOOKMARKS_GEWIJZIGD, bijgewerkt);
      window.removeEventListener("focus", bijgewerkt);
    };
  }, [laad]);

  const wissel = useCallback(async (tweet: XPost, bewaren: boolean): Promise<{ ok: boolean; error?: string }> => {
    const resultaat = await wisselXBookmarkApi(tweet, bewaren);
    if (!resultaat.ok) return resultaat;
    zetBookmarks(huidig => {
      const zonder = huidig.filter(item => item.tweet.id !== tweet.id);
      return bewaren
        ? [{ tweet, savedAt: resultaat.savedAt ?? new Date().toISOString() }, ...zonder]
        : zonder;
    });
    window.dispatchEvent(new Event(X_BOOKMARKS_GEWIJZIGD));
    return resultaat;
  }, []);

  return {
    bookmarks,
    ids: new Set(bookmarks.map(item => item.tweet.id)),
    geladen,
    wissel,
    herlaad: laad,
  };
}
