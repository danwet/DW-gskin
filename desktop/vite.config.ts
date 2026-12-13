import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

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
      { find: /^@\//, replacement: pad("../") },
    ],
  },
  esbuild: { jsx: "automatic" },
  define: {
    "process.env.NEXT_PUBLIC_SUPABASE_URL": "undefined",
    "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": "undefined",
  },
  build: { outDir: pad("../desktop-dist"), emptyOutDir: true, target: "safari17" },
});
