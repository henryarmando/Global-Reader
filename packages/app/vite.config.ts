import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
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
        // The app shell and its fonts work offline; API calls always go to the server.
        globPatterns: ["**/*.{js,css,html,woff2,png,svg}"],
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
