import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const api = { '/api': { target: 'http://localhost:5000', changeOrigin: true } };

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // PWA (docs/OFFLINE_ARCHITECTURE.md §2). Only the app shell is precached; API responses are
    // NEVER cached by the service worker – offline data lives in IndexedDB only.
    VitePWA({
      registerType: 'prompt', // a new version waits until the user applies it (see UpdatePrompt)
      injectRegister: false, // registered from src/pwa/serviceWorker.js (production only)
      includeManifestIcons: false, // icons are already precached by globPatterns below
      includeAssets: ['icons/favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        id: '/',
        name: 'School Management System',
        short_name: 'School MS',
        description: 'School management: students, staff, attendance, exams and finance.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#F4F7FB',
        theme_color: '#11243D',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icons/maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Versioned precache of the shell: JS, CSS, HTML, fonts, icons. Each build gets new revisions.
        globPatterns: ['**/*.{js,css,html,woff2,png,svg}'],
        // Every app route opens offline from the cached shell; the API is excluded.
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        // No runtimeCaching entries on purpose: nothing from /api is ever stored by the worker.
        runtimeCaching: [],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: { port: 5173, proxy: api },
  // `vite preview` serves the production build (with the service worker) for offline testing.
  preview: { port: 4173, proxy: api },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{js,jsx}'],
    globals: true,
    setupFiles: ['src/test/setup.js'],
  },
});
