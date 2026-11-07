import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8080',
      '/ws': { target: 'ws://localhost:8080', ws: true },
    },
  },
  // three.js lives in the lazily-loaded 3D sim chunk (~530 kB)
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 700 },
})
