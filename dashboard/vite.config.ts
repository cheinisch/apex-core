import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // Im Dev-Modus API-Aufrufe an den Apex-Core weiterleiten
      '/api': {
        target: process.env.APEX_API_URL ?? 'http://localhost:8080',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
      // und an Ollama, damit die Browser-Seite nicht direkt dorthin muss (CORS)
      '/ollama': {
        target: process.env.OLLAMA_URL ?? 'http://localhost:11434',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/ollama/, ''),
      },
    },
  },
});
