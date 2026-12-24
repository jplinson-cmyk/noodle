import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const server = process.env.NOODLE_SERVER ?? 'http://localhost:8090'
const fromServer = ['/api', '/files', '/calendar/feed', '/lti', '/site-images', '^/account/data/\\d+']

export default defineConfig({
  plugins: [react(), tailwindcss()],
  publicDir: 'web/public',
  // The strict Content-Security-Policy allows files of this site only, so nothing is written into the page as data: either.
  build: { outDir: 'dist', assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  server: { proxy: Object.fromEntries(fromServer.map((path) => [path, server])) },
})
