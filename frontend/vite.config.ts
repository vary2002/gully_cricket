import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

// Where /api and /ws go in `npm run dev` / `npm run preview` (override with API_PROXY_TARGET).
const backend = process.env.API_PROXY_TARGET || "http://localhost:8000";
const proxy = {
  "/api": { target: backend, changeOrigin: true },
  // Live score WebSockets
  "/ws": { target: backend.replace(/^http/, "ws"), ws: true, changeOrigin: true },
};

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    proxy,
  },
  // `npm run preview` serves the production build (with the service worker) behind the same proxy.
  preview: {
    port: 4173,
    proxy,
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
