import type { Metadata, Viewport } from "next";
import { Comforter_Brush, Geist } from "next/font/google";
import "./globals.css";
import { GLAS_BOOT } from "@/lib/glas-boot";
import { GlasFilters } from "@/components/kit/glas-filters";
import { ThemeKleur } from "@/components/ThemeKleur";

const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist",
});

const comforterBrush = Comforter_Brush({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-comforter-brush",
});

/**
 * `viewportFit: "cover"` laat de app tot in de veilige marges doorlopen; zonder
 * dat is `env(safe-area-inset-bottom)` op iOS altijd 0.
 */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Laat het layout-viewport meekrimpen als het toetsenbord op iOS uitklapt;
  // vaste elementen (zoals de popup-sheet) blijven dan op hun plek.
  interactiveWidget: "resizes-content",
  // Startkleur voor browsers die theme-color gebruiken. ThemeKleur volgt de app.
  themeColor: "#f2f2f2",
};

export const metadata: Metadata = {
  title: "Gskin",
  description: "What needs your attention after each email triage.",
  // X's video-CDN weigert vreemde Referers; video's laden zonder Referer.
  referrer: "no-referrer",
  applicationName: "Gskin",
  appleWebApp: {
    capable: true,
    title: "Gskin",
    // In de beginschermapp loopt de pagina door onder de statusbalk.
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [{ url: "/favicon.png", sizes: "512x512", type: "image/png" }],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

const themeBoot = `
try {
  var saved = JSON.parse(localStorage.getItem("brief-settings") || "{}");
  var theme = saved.theme || "system";
  var dark = theme === "dark" || (theme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
} catch (e) {}
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${comforterBrush.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBoot }} />
        <script dangerouslySetInnerHTML={{ __html: GLAS_BOOT }} />
      </head>
      <body>
        <ThemeKleur />
        <GlasFilters />
        {children}
      </body>
    </html>
  );
}
