import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // The backend runs separately on port 8010; proxying keeps the browser on one origin.
  server: { proxy: { '/api': { target: 'http://127.0.0.1:8010', ws: true } } },
})