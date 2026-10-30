/** Vite build configuration for the Studio SPA (base path, chunk splits, output dir). */
import { defineConfig } from "vite";
import { alphaTab } from "@coderline/alphatab-vite";
// PWA disabled until stable — SW + deploy churn caused blank screens for some clients.
// import { VitePWA } from "vite-plugin-pwa";
import { readFileSync } from "fs";
import { resolve } from "path";

const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8")) as { version: string };

export default defineConfig({
  base: process.env.VITE_PUBLIC_BASE || "/",
  define: {
    __RIFFBASE_APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [
    // Official alphaTab plugin: bundles worker + audio worklet and copies Bravura fonts /
    // soundfonts next to the build so the renderer and player resolve them at runtime.
    // Assets land in public/alphatab/{font,soundfont} (gitignored, regenerated each build).
    alphaTab({ assetOutputDir: "public/alphatab" }),
  ],
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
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
