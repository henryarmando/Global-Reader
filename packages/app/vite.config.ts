import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { PDF_READER_DATA_CACHE, PDF_READER_DATA_LIST, PDF_READER_DATA_PATH } from "./src/pdf/reader-data";

/** Where pdf.js's data files (fonts, character maps, image decoders) are served from; see src/pdf/pdf-document.ts. */
const PDFJS_ASSETS = PDF_READER_DATA_PATH.replaceAll("/", "");

/**
 * Serves pdf.js's data files in development and copies them into the build, with a
 * list of them (src/pdf/reader-data.ts). The scripting engine is left out.
 */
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
        if (req.url === `/${PDF_READER_DATA_LIST}`) {
          res.setHeader("content-type", "application/json");
          return res.end(JSON.stringify(files));
        }
        if (!file) return next();
        if (file.endsWith(".wasm")) res.setHeader("content-type", "application/wasm");
        res.end(readFileSync(join(root, file)));
      });
    },
    generateBundle() {
      for (const file of files) {
        this.emitFile({ type: "asset", fileName: `${PDFJS_ASSETS}/${file}`, source: readFileSync(join(root, file)) });
      }
      this.emitFile({ type: "asset", fileName: `${PDFJS_ASSETS}/${PDF_READER_DATA_LIST}`, source: JSON.stringify(files) });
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
        globPatterns: ["**/*.{js,mjs,css,html,woff2,png,svg}"],
        // pdf.js's data files are kept on first use instead (src/pdf/reader-data.ts).
        globIgnores: [`${PDFJS_ASSETS}/**`],
        runtimeCaching: [
          {
            // Copied into the service worker as written, so the path is spelled out (PDF_READER_DATA_PATH).
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith("/pdfjs/"),
            handler: "CacheFirst",
            options: { cacheName: PDF_READER_DATA_CACHE },
          },
        ],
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
