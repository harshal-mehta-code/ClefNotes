import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Tells the service worker what the app is made of, so that all of it is there offline. */
function offline(): Plugin {
  let out = 'dist';
  let files: string[] = [];
  return {
    name: 'offline',
    apply: 'build',
    configResolved: (c) => void (out = c.build.outDir),
    generateBundle(_, bundle) {
      // Stand-in typefaces are fetched if a PDF ever wants one, and kept then.
      files = Object.keys(bundle).filter((f) => !/\.(pfb|ttf|map|html)$/.test(f));
    },
    closeBundle() {
      const sw = resolve(out, 'sw.js');
      const all = [...files, 'example.pdf', 'icon.svg', 'manifest.webmanifest'].sort();
      const version = createHash('sha256').update(all.join()).update(readFileSync(resolve(out, 'index.html'))).digest('hex').slice(0, 10);
      const text = readFileSync(sw, 'utf8').replace("VERSION = 'dev'", `VERSION = '${version}'`).replace('FILES = []', `FILES = ${JSON.stringify(all)}`);
      writeFileSync(sw, text);
    },
  };
}

// Static SPA. No server, no API keys, no backend: deployable to any static host.
// `base` is overridable so GitHub Pages project sites work: BASE=/ClefNotes/ npm run build
export default defineConfig({
  base: process.env.BASE ?? '/',
  plugins: [react(), offline()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: { pdf: ['pdfjs-dist'] },
      },
    },
  },
  worker: { format: 'es' },
});
