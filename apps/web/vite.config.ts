import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

// In development the Vite server proxies /api and /files to the API, so the
// browser sees a single origin (simplest for the refresh-token cookie).
// In production the static build is served from any web host/CDN and talks to
// the API at VITE_API_URL (CORS + credentials are configured on the API).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const target = env.DEV_API_PROXY_TARGET || "http://localhost:4000";
  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        "/api": { target, changeOrigin: false },
        "/files": { target, changeOrigin: false },
      },
    },
    build: { outDir: "dist", sourcemap: true },
  };
});
