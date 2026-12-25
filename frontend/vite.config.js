import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { listenUploads } from './server/uploads.mjs'

function photoStorage(url) {
  const start = server => {
    const uploads = listenUploads(url)
    server.httpServer?.once('close', () => uploads.close())
  }
  return { name: 'trustdrive-uploads', configureServer: start, configurePreviewServer: start }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), photoStorage(loadEnv(mode, '.').VITE_UPLOAD_URL || undefined)],
}))
