import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The back office talks to the API through the dev proxy, so no CORS is needed locally.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    proxy: { "/admin": process.env.API_URL ?? "http://localhost:3000" },
  },
});
