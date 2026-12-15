import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

/** Where pdf.js's data files (fonts, character maps, image decoders) are served from; see src/pdf/pdf-document.ts. */
const PDFJS_ASSETS = "pdfjs";

/** Serves pdf.js's data files in development and copies them into the build. The scripting engine is left out. */
function pdfjsAssets(): Plugin {
  const root = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  const files = ["cmaps", "standard_fonts", "wasm", "iccs"].flatMap((dir) =>
    readdirSync(join(root, dir))
      .filter((name) => !name.startsWith("quickjs") && !name.startsWith("LICENSE"))
      .map((name) => `${dir}/${name}`),
  );
  return {
    name: "pdfjs-assets",
    configureServer(server) {
      server.middlewares.use(`/${PDFJS_ASSETS}/`, (req, res, next) => {
        const file = files.find((f) => `/${f}` === req.url);
        if (!file) return next();
        if (file.endsWith(".wasm")) res.setHeader("content-type", "application/wasm");
        res.end(readFileSync(join(root, file)));
      });
    },
    generateBundle() {
      for (const file of files) {
        this.emitFile({ type: "asset", fileName: `${PDFJS_ASSETS}/${file}`, source: readFileSync(join(root, file)) });
      }
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    pdfjsAssets(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icons/icon.svg"],
      manifest: {
        name: "Global Reader",
        short_name: "Reader",
        description: "Your reading hub across free Sources.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#fbf7ef",
        theme_color: "#fbf7ef",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // The app shell, its fonts and the pdf.js worker (.mjs) work offline, so downloaded
        // Chapters open with no connection; API calls always go to the server.
        globPatterns: ["**/*.{js,mjs,css,html,woff2,png,svg}", `${PDFJS_ASSETS}/**/*`],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  server: {
    // `npm run dev:app` talks to `npm run dev:server`.
    proxy: { "/api": "http://127.0.0.1:8787" },
  },
});
