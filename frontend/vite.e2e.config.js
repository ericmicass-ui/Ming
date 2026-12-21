// Test-only build: jsdom cannot run <script type="module">, so bundle the Vue app as a classic IIFE script.
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'

export default defineConfig({
  plugins: [vue()],
  base: '/static/vue/',
  publicDir: false,
  build: {
    outDir: resolve(__dirname, '../.e2e-bundle'),
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: { entry: resolve(__dirname, 'src/main.js'), name: 'SpeakMateApp', formats: ['iife'], fileName: () => 'app.iife.js' }
  },
  define: { 'process.env.NODE_ENV': '"production"' }
})
