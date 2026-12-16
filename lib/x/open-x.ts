export async function openXOpX(url: string): Promise<boolean> {
  if (typeof document === "undefined" || !document.documentElement.hasAttribute("data-gskin-desktop")) return false;
  try {
    const antwoord = await fetch("/native/x-page-popup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    return antwoord.ok;
  } catch {
    return false;
  }
}

export function openXLink(event: { preventDefault(): void; stopPropagation(): void }, url: string) {
  if (typeof document === "undefined" || !document.documentElement.hasAttribute("data-gskin-desktop")) return;
  event.preventDefault();
  event.stopPropagation();
  void openXOpX(url).then(geopend => {
    if (!geopend) window.open(url, "_blank", "noopener,noreferrer");
  });
}
