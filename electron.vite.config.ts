import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Production builds get a strict CSP <meta>. The page loads from file://, where response-header
 * CSP does not apply. Dev is skipped because Vite injects an inline refresh script.
 */
function cspMeta(): Plugin {
  const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'";
  return {
    name: 'overclock-csp',
    apply: 'build',
    transformIndexHtml: (html: string) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`),
  };
}

export default defineConfig({
  main: {
    build: { externalizeDeps: true, rolldownOptions: { input: { index: resolve('src/main/index.ts') } } },
  },
  preload: {
    // Sandboxed preloads must be CommonJS.
    build: {
      externalizeDeps: true,
      rolldownOptions: {
        input: { index: resolve('src/preload/index.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve('src/renderer'),
    resolve: { alias: { '@core': resolve('src/core') } },
    build: { rolldownOptions: { input: { index: resolve('src/renderer/index.html') } } },
    plugins: [react(), cspMeta()],
  },
});
