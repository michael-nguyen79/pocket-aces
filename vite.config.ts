import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import fs from 'node:fs';

const includePacks = process.env.INCLUDE_PACKS === '1';

/**
 * Ship the source license with the build. The dev server serves locally imported packs from public/packs/.
 * Production output includes those packs only when INCLUDE_PACKS=1 is set for a private local build.
 */
function prepareProductionFiles(): Plugin {
  let outDir = 'dist';
  return {
    name: 'prepare-production-files',
    apply: 'build',
    configResolved(c) { outDir = path.resolve(c.root, c.build.outDir); },
    generateBundle() {
      const source = fs.readFileSync(path.resolve(__dirname, 'LICENSE'));
      this.emitFile({ type: 'asset', fileName: 'LICENSE.txt', source });
    },
    closeBundle() {
      if (includePacks) return;
      fs.rmSync(path.join(outDir, 'packs'), { recursive: true, force: true });
    },
  };
}

export default defineConfig({
  base: process.env.GAME_BASE_PATH || '/',
  plugins: [react(), prepareProductionFiles()],
  define: { 'import.meta.env.INCLUDE_PACKS': JSON.stringify(includePacks) },
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  build: {
    outDir: 'dist', assetsInlineLimit: 0, sourcemap: false,
    // import.html receives saves handed over from the game's previous web address (src/import-save.ts)
    rollupOptions: { input: { main: path.resolve(__dirname, 'index.html'), import: path.resolve(__dirname, 'import.html') } },
  },
  server: { port: 5173 },
});
