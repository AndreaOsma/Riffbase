import { defineConfig } from "vite";

export default defineConfig({
  base: process.env.VITE_PUBLIC_BASE || "/",
  server: {
    host: true, // Para que --host funcione correctamente
    proxy: {
      // Redirige las llamadas a /api hacia tu backend en el puerto 3000
      // Ajusta el puerto 3000 si tu backend usa otro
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
        },
      },
    },
  },
});

