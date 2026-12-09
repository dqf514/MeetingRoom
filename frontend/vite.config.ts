import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Backend origin used by the dev-server proxy only. The built bundle never
// talks to this value: the backend serves `dist/` itself.
const backendOrigin = process.env.VITE_BACKEND_ORIGIN || 'http://localhost:8000';

export default defineConfig({
  // Absolute asset paths: deep SPA routes such as `/m/123456789` must still
  // resolve `/assets/*`; the backend serves `dist/` from the site root.
  base: '/',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: backendOrigin, changeOrigin: true, ws: true },
      '/recorder': { target: backendOrigin, changeOrigin: true, ws: true },
    },
  },
  preview: { port: 4173 },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        recorder: fileURLToPath(new URL('./recorder/index.html', import.meta.url)),
      },
    },
  },
});
