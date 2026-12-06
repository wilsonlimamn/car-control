import { fileURLToPath } from 'node:url';
import legacy from '@vitejs/plugin-legacy';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'path';
import { defineConfig, Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'package.json'), 'utf8'));
const buildTarget = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'build-target.json'), 'utf8'));
const isCapacitorBuild = process.env.CAPACITOR_BUILD === 'true';

const versionManifestPath = path.resolve(rootDir, 'public', 'version.json');
let versionManifest = { version: pkg.version || '1.0.0', build: '1', notas: '' };
try {
  if (fs.existsSync(versionManifestPath)) {
    versionManifest = JSON.parse(fs.readFileSync(versionManifestPath, 'utf8'));
  }
} catch {
  // Use defaults
}

const legacyTargets = String(buildTarget.legacyBrowsers)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function classicAndroidWebViewPlugin(capacitorBuild: boolean): Plugin {
  return {
    name: 'classic-android-webview-compat',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        // Strip crossorigin from local script/stylesheet tags to avoid Android WebView CORS quirks,
        // while keeping type="module" and nomodule intact for @vitejs/plugin-legacy.
        return html
          .replace(/(<script\b[^>]*?)\s+crossorigin(?:="[^"]*")?/gi, '$1')
          .replace(/(<link\b[^>]*?)\s+crossorigin(?:="[^"]*")?/gi, '$1');
      },
    },
    closeBundle() {
      const distDir = path.resolve(rootDir, 'dist');
      // Keep dist/version.json synced with package.json version & build
      if (fs.existsSync(distDir)) {
        const syncedManifest = {
          version: pkg.version || versionManifest.version || '1.0.0',
          build: String(versionManifest.build || '1'),
          notas: String(versionManifest.notas || 'Melhorias de desempenho e estabilidade.'),
        };
        fs.writeFileSync(path.join(distDir, 'version.json'), JSON.stringify(syncedManifest, null, 2) + '\n', 'utf8');
      }

      if (!capacitorBuild) return;
      for (const file of ['sw.js', 'registerSW.js']) {
        const target = path.join(distDir, file);
        if (fs.existsSync(target)) {
          fs.rmSync(target, { force: true });
        }
      }
      if (fs.existsSync(distDir)) {
        for (const entry of fs.readdirSync(distDir)) {
          if (/^workbox-.*\.js$/i.test(entry)) {
            fs.rmSync(path.join(distDir, entry), { force: true });
          }
        }
      }
    },
  };
}

function noCacheVersionJsonPlugin(): Plugin {
  const applyNoCacheHeaders = (
    reqUrl: string | undefined,
    res: { setHeader: (name: string, value: string) => void }
  ) => {
    if (reqUrl && /^\/version\.json(?:\?|$)/i.test(reqUrl)) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  };
  return {
    name: 'no-cache-version-json',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        applyNoCacheHeaders(req.url, res);
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        applyNoCacheHeaders(req.url, res);
        next();
      });
    },
  };
}

export default defineConfig(() => {
  return {
    define: {
      'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version || versionManifest.version || '1.0.0'),
      'import.meta.env.VITE_APP_BUILD': JSON.stringify(String(versionManifest.build || '1')),
      'import.meta.env.VITE_MIN_CHROMIUM': JSON.stringify(String(buildTarget.minTestedChromium)),
      'import.meta.env.VITE_GITHUB_REPO': JSON.stringify(process.env.VITE_GITHUB_REPO || 'wilsonlimamn/car-control'),
    },
    plugins: [
      react(),
      noCacheVersionJsonPlugin(),
      legacy({
        targets: legacyTargets,
        modernTargets: buildTarget.modernBrowsers,
        modernPolyfills: true,
        polyfills: true,
        renderLegacyChunks: true,
      }),
      VitePWA({
        disable: isCapacitorBuild,
        injectRegister: false,
        registerType: 'prompt',
        manifestFilename: 'manifest.json',
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'sql-wasm.wasm',
          'sql-asm.js',
        ],
        manifest: {
          id: '/',
          name: 'Car Control - Auto em Dia',
          short_name: 'Car Control',
          description: 'Cockpit automotivo offline para controle de manutenção, autonomia e peças na central multimídia.',
          theme_color: '#05070c',
          background_color: '#05070c',
          display: 'fullscreen',
          orientation: 'landscape',
          lang: 'pt-BR',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          cacheId: `car-control-v${pkg.version || '1.0.0'}`,
          cleanupOutdatedCaches: true,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,wasm,woff,woff2}'],
          globIgnores: ['**/sql-asm*.js', '**/version.json'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          runtimeCaching: [
            {
              urlPattern: /\/version\.json(?:\?.*)?$/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /\/(?:sql-asm\.js|sql-wasm\.wasm)(?:\?.*)?$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'sql-engine-assets-cache',
                expiration: {
                  maxEntries: 4,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: ({ url, request, sameOrigin }) =>
                sameOrigin &&
                url.pathname !== '/version.json' &&
                (request.mode === 'navigate' ||
                  request.destination === 'document' ||
                  request.destination === 'script' ||
                  request.destination === 'style' ||
                  request.destination === 'worker'),
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'car-control-app-shell',
                expiration: {
                  maxEntries: 80,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
          type: 'module',
        },
      }),
      classicAndroidWebViewPlugin(isCapacitorBuild),
    ],
    resolve: {
      alias: {
        '@': rootDir,
      },
    },
    build: {
      cssTarget: buildTarget.cssTarget,
      cssMinify: 'esbuild' as const,
      modulePreload: false,
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
