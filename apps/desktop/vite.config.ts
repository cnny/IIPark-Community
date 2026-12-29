import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { createManualChunks, i18nLocaleSplitPlugin, katexWoff2OnlyPlugin } from './scripts/vite-plugins.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), katexWoff2OnlyPlugin(), i18nLocaleSplitPlugin(__dirname)],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@renderer': path.resolve(__dirname, 'src/renderer')
    }
  },
  server: {
    port: 5175,
    strictPort: true
  },
  build: {
    outDir: 'dist/renderer',
    rollupOptions: {
      output: {
        manualChunks: createManualChunks()
      }
    },
    emptyOutDir: true
  }
})
