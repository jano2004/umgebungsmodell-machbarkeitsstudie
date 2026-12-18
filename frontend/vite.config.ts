import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// Im Entwicklungsmodus leitet Vite /api an das Backend weiter.
export default defineConfig({
  plugins: [vue()],
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:8000' } },
})
