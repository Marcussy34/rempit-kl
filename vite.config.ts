import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

// Multi-entry Vite config serving the main game and standalone gallery harness.
export default defineConfig({
  server: {
    port: 5180,
    strictPort: true,
  },
  preview: {
    port: 5181,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        gallery: fileURLToPath(new URL('./gallery.html', import.meta.url)),
      },
    },
  },
});
