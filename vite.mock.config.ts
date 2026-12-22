import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Development only. `npm run build` uses vite.config.ts, which knows nothing about mock/. */
export default defineConfig({
  root: 'mock',
  plugins: [react()],
  resolve: { alias: { '@forge/bridge': here('./mock/bridge.ts'), '@forge/api': here('./mock/forge-api.ts') } },
  server: { port: 5199, strictPort: true, fs: { allow: [here('.')] } },
  build: { outDir: '../.mock-build', emptyOutDir: true, target: 'es2022' },
});
