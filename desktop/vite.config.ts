import { defineConfig } from 'vite';

export default defineConfig({
  base: '/native/',
  clearScreen: false,
  server: { host: '127.0.0.1', port: 1420, strictPort: true },
  build: { outDir: '../frontend/dist/native', emptyOutDir: true },
});
