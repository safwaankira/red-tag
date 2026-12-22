import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'static/main',
  // Forge serves the files from a path that is only known at run time.
  base: './',
  plugins: [react()],
  build: {
    outDir: 'build',
    emptyOutDir: true,
    // Fonts stay files: Forge's content policy does not allow data: URLs for them.
    assetsInlineLimit: 0,
  },
});
