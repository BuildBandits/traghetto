import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Small files as data: URLs inside the CSS would be refused by our font-src 'self'.
  build: { assetsInlineLimit: 0 },
  server: {
    // wrangler dev serves the API on port 8787 during local development.
    proxy: { "/api": "http://localhost:8787" },
  },
});
