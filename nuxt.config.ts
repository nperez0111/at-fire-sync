import { defineNuxtConfig } from 'nuxt/config'

const host = process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS

export default defineNuxtConfig({
  compatibilityDate: '2026-12-19',
  serverDir: 'src',
  components: [
    {
      path: '~/components',
      extensions: ['vue'],
      ignore: ['**/*.{test,spec}.vue', '**/__tests__/**'],
    },
  ],
  app: {
    head: {
      htmlAttrs: { lang: 'en' },
      // Apply the saved scheme before first paint, even on a cold cache.
      script: [
        {
          tagPriority: 'critical',
          innerHTML: `try {
            const saved = localStorage.getItem('theme')
            if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved
          } catch { /* Storage can be blocked. */ }`,
        },
      ],
    },
  },
  css: ['~/assets/css/base.css', '~/assets/css/fallback.generated.css'],
  runtimeConfig: { public: { origin: '' } },
  devtools: { enabled: false },
  telemetry: false,
  $development: {
    vite: {
      // src/plugins/security.ts adapts Nuxt's dev asset tags for this mode.
      experimental: { bundledDev: true },
      // Nitro's dev worker loads external dependencies in Node. OpenTelemetry's
      // "module" entry uses directory imports that only a bundler can resolve.
      environments: { nitro: { resolve: { mainFields: ['main'] } } },
    },
  },
  typescript: {
    // Nuxt's generated route declarations also pull server types into the app.
    tsConfig: {
      compilerOptions: { noUncheckedIndexedAccess: false, lib: ['DOM.AsyncIterable'] },
    },
    serverTsConfig: {
      include: [
        '../test/**/*.test.ts',
        '../test/support/**/*.ts',
        '../packages/client/test/**/*.ts',
      ],
      compilerOptions: {
        lib: ['DOM', 'DOM.AsyncIterable'],
      },
    },
  },
  nitro: {
    preset: 'node-server',
    compressPublicAssets: true,
    tracingChannel: true,
    experimental: { tracingLogger: process.env.BUILD_TRACE === '1' },
  },
  hooks: {
    'vite:serverCreated'(server) {
      // Bundled dev watches the client graph. Nitro still needs server edits.
      server.watcher.add(`${import.meta.dirname}/src`)
    },
    ready(nuxt) {
      // The dev worker inherits its file creation mask and cannot change it.
      if (nuxt.options.dev) process.umask(0o077)
    },
  },
  vite: {
    server: {
      ws:
        host && process.env.ORIGIN === `https://${host}`
          ? { protocol: 'wss', clientPort: 443 }
          : undefined,
      fs: {
        deny: [
          '.env',
          '.env.*',
          '*.{crt,pem,key,p12,pfx,cer,der}',
          '.npmrc',
          '.yarnrc.yml',
          '**/.git/**',
          'key',
          '*.sqlite*',
          '*.db*',
        ],
      },
    },
  },
})
