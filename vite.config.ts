
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { handleYtSearch } from './server/ytSearchCore.js'

// Serves /api/yt-search during `npm run dev` exactly like the Vercel function does in production
const ytSearchDevApi = (): Plugin => ({
  name: 'og-yt-search-dev-api',
  configureServer(server) {
    server.middlewares.use('/api/yt-search', async (req, res) => {
      const url = new URL(req.url || '', 'http://localhost')
      const { status, body } = await handleYtSearch(url.searchParams.get('q'), url.searchParams.get('limit'))
      res.statusCode = status
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(body))
    })
  },
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), ytSearchDevApi()],
  server: {
    host: true,
    port: 5173,
  },
})
