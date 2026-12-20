import { defineConfig } from "vite";

export default defineConfig({
  // Havok ships a .wasm file that Vite's dependency pre-bundler mangles; serve it as-is.
  optimizeDeps: {
    exclude: ["@babylonjs/havok"],
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 8000,
  },
  server: {
    port: 5173,
  },
});
