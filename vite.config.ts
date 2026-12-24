import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const server = process.env.NOODLE_SERVER ?? 'http://localhost:8091'
/** Every address that a module answers itself in its `http`. */
const fromServer = ['/api', '/files', '/quiz-files', '/calendar/feed', '/lti', '/site-images', '^/account/data/\\d+', '^/activities/\\d+/(open|\\S+/(download|worksheet))']

/** Writes file.js.gz beside file.js. The server sends that one, so a page is a third of the size and nothing is packed while people wait. */
const packed: Plugin = {
  name: 'packed',
  apply: 'build',
  writeBundle({ dir = '' }, files) {
    for (const [name, file] of Object.entries(files)) {
      if (/\.(js|css)$/.test(name)) writeFileSync(join(dir, `${name}.gz`), gzipSync(file.type === 'chunk' ? file.code : file.source, { level: 9 }))
    }
  },
}

export default defineConfig({
  plugins: [react(), tailwindcss(), packed],
  publicDir: 'web/public',
  // The strict Content-Security-Policy allows files of this site only, so nothing is written into the page as data: either.
  build: { outDir: 'dist', assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  server: { proxy: Object.fromEntries(fromServer.map((path) => [path, server])) },
})
