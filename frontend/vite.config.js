import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const backend = process.env.API_TARGET || 'http://127.0.0.1:3000'
const media = process.env.MEDIA_TARGET || 'http://127.0.0.1:8888'

const apiProxy = {
  '/api': { target: backend, changeOrigin: true, cookieDomainRewrite: { '*': '' } },
  '/integrations': { target: backend, changeOrigin: true, cookieDomainRewrite: { '*': '' } },
}

export default defineConfig({
  plugins: [react()],
  test: {
    exclude: ['**/node_modules/**', '**/e2e/**'],
  },
  base: './',
  server: {
    proxy: {
      ...apiProxy,
      '/img': { target: media, changeOrigin: true },
      '/gif': { target: media, changeOrigin: true }
    }
  },
  preview: {
    proxy: apiProxy,
  },
  build: { chunkSizeWarningLimit: 1500 }
})
