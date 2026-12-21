import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'

export default defineConfig({
  plugins: [vue()],
  base: '/static/vue/',
  server: {
    host: '127.0.0.1',
    port: 5173,
    // main.js imports ../../static/css/style.css, which lives outside the Vite root.
    fs: { allow: ['..'] },
    proxy: { '/api': 'http://127.0.0.1:5000' }
  },
  build: {
    outDir: resolve(__dirname, '../static/vue'),
    emptyOutDir: true,
    assetsDir: 'assets'
  }
})
