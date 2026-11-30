import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import { vanillaExtractPlugin } from "@vanilla-extract/vite-plugin";

export default defineConfig({
  plugins: [react(), vanillaExtractPlugin()],
  server: {
    proxy: {
      "/api": {
        target: process.env.API_URL ?? "http://localhost:3100",
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});
