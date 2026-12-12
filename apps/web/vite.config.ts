import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const apiTarget = process.env.VITE_API_PROXY ?? 'http://localhost:4000';

/** Writes 404.html (SPA deep-link fallback) and .nojekyll for static hosts such as GitHub Pages. */
function staticHostFallback(): Plugin {
  let outDir = 'dist';
  return {
    name: 'static-host-fallback',
    apply: 'build',
    configResolved(c) { outDir = path.resolve(c.root, c.build.outDir); },
    closeBundle() {
      copyFileSync(path.join(outDir, 'index.html'), path.join(outDir, '404.html'));
      writeFileSync(path.join(outDir, '.nojekyll'), '');
    },
  };
}

export default defineConfig(({ mode }) => {
  if (mode === 'pages') {
    // GitHub Pages settings live in pages.config.json; real environment variables still take precedence.
    const pages = JSON.parse(readFileSync(path.join(__dirname, 'pages.config.json'), 'utf8')) as { base?: string; apiUrl?: string };
    process.env.VITE_BASE ??= pages.base ?? '/';
    process.env.VITE_API_URL ??= pages.apiUrl ?? '';
  }
  const env = loadEnv(mode, __dirname, 'VITE_');
  return {
  // Sub-path when served from https://<user>.github.io/<repo>/ (set VITE_BASE in .env.pages).
  base: env.VITE_BASE || '/',
  plugins: [react(), tailwindcss(), staticHostFallback()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  server: {
    port: 5173,
    host: true,
    proxy: { '/api': { target: apiTarget, changeOrigin: false } },
  },
  preview: { port: 8080, proxy: { '/api': { target: apiTarget } } },
  build: {
    sourcemap: mode !== 'pages',
    chunkSizeWarningLimit: 1200,
    rollupOptions: { output: { manualChunks: { videojs: ['video.js'], vendor: ['react', 'react-dom', 'react-router-dom', '@tanstack/react-query'] } } },
  },
  test: { environment: 'jsdom', setupFiles: ['./src/test-setup.ts'], include: ['src/**/*.test.{ts,tsx}'] },
  };
});
