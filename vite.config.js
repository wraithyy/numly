import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// The service worker stays hand-written; at build time it gets the list of hashed files to precache.
function serviceWorker() {
  return {
    name: 'numly-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const shell = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/apple-touch-icon.png', ...Object.keys(bundle).filter(f => !f.endsWith('.woff')).map(f => `/${f}`)] // woff2 is enough for every browser that runs the app;
      const source = readFileSync(new URL('./web/sw.js', import.meta.url), 'utf8');
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: source.replace('self.__SHELL', JSON.stringify(shell)) });
    },
  };
}

// The build re-emits the entry <script> and drops blocking="render"; put it back, or page transitions capture a blank body.
const renderBlockingEntry = {
  name: 'numly-render-blocking-entry',
  apply: 'build',
  transformIndexHtml: { order: 'post', handler: html => html.replace('<script type="module" crossorigin', '<script type="module" blocking="render" crossorigin') },
};

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  root: 'web',
  // release-please bumps package.json; the footer shows the version beside the changelog link
  define: { __VERSION__: JSON.stringify(version) },
  plugins: [svelte(), serviceWorker(), renderBlockingEntry],
  build: { outDir: '../dist', emptyOutDir: true },
  // `npm run dev` runs the Worker on 8790; the API (including the WebSocket) is proxied to it.
  server: { port: 5173, proxy: { '/api': { target: 'http://127.0.0.1:8790', ws: true } } },
});
