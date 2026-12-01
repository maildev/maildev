import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'path'

// The dev API server reads API_PORT/API_HOST (see packages/api/src/dev.ts), so
// the proxy follows the same variables. That lets `pnpm dev` run alongside
// something already holding the default 1025/1080 ports.
const API_HOST = process.env.API_HOST ?? 'localhost'
const API_PORT = process.env.API_PORT ?? '1080'
const API_TARGET = `http://${API_HOST === '0.0.0.0' ? 'localhost' : API_HOST}:${API_PORT}`

export default defineConfig({
  // Relative base so the built asset URLs resolve against the injected
  // <base href> tag, letting MailDev be served under any base path
  // (root or a reverse-proxy sub-path) without a rebuild.
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        // API routes are served under the /api prefix (see @maildev/api
        // registerRoutes), so forward the path unchanged — do NOT strip /api.
        target: API_TARGET,
        changeOrigin: true,
      },
      '/ses': {
        // SES emulation is mounted at /ses on the API server (see
        // @maildev/api's ses routes), so dev clients can point at the UI origin.
        target: API_TARGET,
        changeOrigin: true,
      },
      '/socket.io': {
        target: API_TARGET,
        ws: true,
        // Suppress EPIPE errors when API server restarts
        configure: (proxy) => {
          proxy.on('error', (err) => {
            if ((err as NodeJS.ErrnoException).code !== 'EPIPE') {
              console.error('WebSocket proxy error:', err.message)
            }
          })
        },
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
})
