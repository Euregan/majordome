import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import { vanillaExtractPlugin } from "@vanilla-extract/vite-plugin";

export default defineConfig({
  plugins: [react(), vanillaExtractPlugin()],
  server: {
    // Read files only once a write has finished, or a file read mid-save gets cached empty
    watch: { awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 } },
    proxy: {
      "/api": {
        target: process.env.API_URL ?? "http://localhost:3100",
        ws: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});
