import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { cpSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const pad = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: pad("./"),
  publicDir: pad("../public"),
  envDir: pad("./"),
  resolve: {
    alias: [
      { find: "next/link", replacement: pad("./Link.tsx") },
      { find: "next/navigation", replacement: pad("./navigatie.ts") },
      { find: "@/app/login/actions", replacement: pad("./login.ts") },
      { find: "@spz-loader/core", replacement: pad("../lib/gev/no-splats.ts") },
      { find: "@/components/FocusKaart", replacement: pad("../components/FocusKaartDesktop.tsx") },
      { find: "@/components/HermesOffice", replacement: pad("../components/HermesOfficeDesktop.tsx") },
      { find: "@/components/AgentTeamPopup", replacement: pad("../components/AgentTeamPopupDesktop.tsx") },
      { find: /^@\//, replacement: pad("../") },
    ],
  },
  plugins: [{ name: "focus-cesium-runtime", apply: "build", closeBundle() {
    const source=pad("../node_modules/cesium/Build/Cesium"), dest=pad("../desktop-dist/cesium");
    mkdirSync(dest,{recursive:true});
    for (const dir of ["Assets","ThirdParty","Widgets","Workers"]) cpSync(resolve(source,dir),resolve(dest,dir),{recursive:true});
    const vectorSrc=pad("../node_modules/maplibre-gl/dist"), vectorDest=pad("../desktop-dist/maplibre");
    mkdirSync(vectorDest,{recursive:true});
    for (const naam of ["maplibre-gl-worker.mjs","maplibre-gl-shared.mjs"]) cpSync(resolve(vectorSrc,naam),resolve(vectorDest,naam));
    cpSync(pad("../node_modules/maplibre-gl/LICENSE.txt"),resolve(vectorDest,"LICENSE.txt"));
  }}],
  esbuild: { jsx: "automatic" },
  define: {
    "process.env.NEXT_PUBLIC_SUPABASE_URL": "undefined",
    "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": "undefined",
  },
  build: { outDir: pad("../desktop-dist"), emptyOutDir: true, target: "safari17" },
});
