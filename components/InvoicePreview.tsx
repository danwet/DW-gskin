"use client";

import { useEffect, useRef, useState } from "react";

export function InvoicePreview({ url, title, allePaginas = false }: { url: string; title: string; allePaginas?: boolean }) {
  const houderRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | null = null;
    setFailed(false);
    houderRef.current?.replaceChildren();

    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const task = pdfjs.getDocument(url);
        destroy = () => {
          void task.destroy();
        };
        const pdf = await task.promise;
        if (cancelled) return;
        const houder = houderRef.current;
        if (!houder) return;
        const aantal = allePaginas ? pdf.numPages : 1;
        const breedte = Math.max(houder.clientWidth || 520, 320);
        const eerstePagina = await pdf.getPage(1);
        const basisBreedte = eerstePagina.getViewport({ scale: 1 }).width;
        for (let nummer = 1; nummer <= aantal; nummer += 1) {
          if (cancelled) return;
          const page = nummer === 1 ? eerstePagina : await pdf.getPage(nummer);
          const viewport = page.getViewport({ scale: breedte / basisBreedte });
          const canvas = document.createElement("canvas");
          canvas.className = "block h-auto w-full bg-white";
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", `${title} — pagina ${nummer} van ${aantal}`);
          if (nummer > 1) canvas.style.marginTop = "12px";
          houder.appendChild(canvas);
          const context = canvas.getContext("2d");
          if (!context) return;
          const ratio = Math.min(window.devicePixelRatio || 1, 2);
          canvas.width = Math.floor(viewport.width * ratio);
          canvas.height = Math.floor(viewport.height * ratio);
          context.setTransform(ratio, 0, 0, ratio, 0, 0);
          await page.render({ canvasContext: context, viewport }).promise;
        }
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      destroy?.();
      houderRef.current?.replaceChildren();
    };
  }, [url, title, allePaginas]);

  if (failed) {
    return (
      <iframe
        title={title}
        src={url}
        className="h-[min(60vh,640px)] min-h-[420px] w-full rounded-xl border border-[var(--line)] bg-white"
      />
    );
  }

  return (
    <div ref={houderRef} aria-label={title} className="min-h-[420px] w-full overflow-auto rounded-xl border border-[var(--line)] bg-white">
    </div>
  );
}
