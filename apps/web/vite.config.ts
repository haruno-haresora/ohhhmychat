import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "prompt",
      includeAssets: ["icon.svg"],
      manifest: {
        name: "OhhhMyChat",
        short_name: "OhhhMyChat",
        description: "A private, self-hosted chat app for your local network.",
        theme_color: "#c95e41",
        background_color: "#f7f4ed",
        display: "standalone",
        start_url: "/",
        scope: "/",
        icons: [
          {
            src: "/icon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any maskable",
          },
        ],
      },
      workbox: {
        // Fontsource splits CJK/emoji into unicode ranges. Let the browser fetch and
        // cache only ranges that are actually used instead of precaching every font.
        globPatterns: ["**/*.{js,css,html,svg}"],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/ws(?:\/|$)/],
      },
    }),
  ],
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:3000", changeOrigin: true },
      // Preserve the browser-facing LAN host so the server's WebSocket Origin
      // check sees the same authority on phones and other development clients.
      "/ws": { target: "ws://127.0.0.1:3000", ws: true, changeOrigin: false },
    },
  },
  build: {
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes("node_modules/katex") ||
            id.includes("react-markdown") ||
            id.includes("remark-") ||
            id.includes("rehype-")
          ) {
            return "markdown";
          }
          return undefined;
        },
      },
    },
  },
});
