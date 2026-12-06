import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  optimizeDeps: {
    exclude: ['@imgly/background-removal'],
  },
  server: {
    host: true,
    port: 5173,
  },
});
