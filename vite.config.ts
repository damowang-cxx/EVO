import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  root: ".",
  publicDir: "context-bridge/public",
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true
  },
  build: {
    outDir: "dist/renderer",
    emptyOutDir: false,
    rollupOptions: {
      input: {
        avatar: resolve(__dirname, "context-bridge/avatar.html"),
        chat: resolve(__dirname, "context-bridge/chat.html")
      }
    }
  }
});

