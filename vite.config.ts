import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5175,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
});
