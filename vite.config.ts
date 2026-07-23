/** Vite build configuration for the Studio SPA (base path, chunk splits, output dir). */
import { defineConfig } from "vite";
// PWA disabled until stable — SW + deploy churn caused blank screens for some clients.
// import { VitePWA } from "vite-plugin-pwa";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "fs";
import { resolve } from "path";

const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8")) as { version: string };

export default defineConfig({
  base: process.env.VITE_PUBLIC_BASE || "/",
  define: {
    __RIFFBASE_APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [
    {
      name: "alphatab-assets",
      buildStart() {
        const workerSrc = resolve("node_modules/@coderline/alphatab/dist/alphaTab.worker.mjs");
        const publicDir = resolve("public/alphatab");
        if (!existsSync(publicDir)) mkdirSync(publicDir, { recursive: true });
        if (existsSync(workerSrc)) {
          copyFileSync(workerSrc, resolve(publicDir, "alphatab.worker.mjs"));
        }
      },
    },
  ],
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        secure: false,
      }
    }
  },
  build: {
    chunkSizeWarningLimit: 1300,
    outDir: "dist",
    emptyDirWarningThreshold: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          osmd: ["opensheetmusicdisplay"],
          wavesurfer: ["wavesurfer.js"],
          alphatab: ["@coderline/alphatab"],
        },
      },
    },
  },
});
