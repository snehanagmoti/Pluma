import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  envPrefix: ["VITE_", "REACT_APP_"],
  // Same-origin API in development, mirroring production where the API
  // serves the client. Keeps session cookies first-party.
  server: {
    port: 3000,
    proxy: {
      "/api": { target: process.env.VITE_DEV_API_TARGET || "http://localhost:5000", changeOrigin: false, ws: true },
    },
  },
  build: {
    sourcemap: false,
    target: "es2020",
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.js"],
    css: false,
  },
});
