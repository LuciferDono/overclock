// Browser-only preview of the renderer, no Electron. The mock API installs itself because
// window.overclock is undefined. Run: npx vite --config src/renderer/vite.browser.config.ts
// Named so neither electron-vite nor plain vite auto-discovers it.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: here('.'),
  resolve: { alias: { '@core': here('../core') } },
  plugins: [react()],
  server: { port: 5191, strictPort: true },
});
