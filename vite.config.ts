import { defineConfig } from 'vite-plus'
import { nitro } from 'nitro/vite'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { execFile } from 'node:child_process'

const typeahead = '@substrate-system/actor-typeahead'
const entries = new Map(
  ['appearance', 'devices', 'setup', 'signin', 'verify', 'records', 'bookmarks', 'typeahead'].map(
    (name) => [`/${name}.js`, `src/client/${name}.jsx`],
  ),
)
entries.set('/typeahead.css', 'src/client/typeahead.css')
// Only public, build-time files get immutable URLs. Account HTML stays private.
const digest = createHash('sha256')
const files = readdirSync('public', { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => `${entry.parentPath}/${entry.name}`)
for (const name of files.sort()) {
  digest.update(name).update(readFileSync(name))
}
const baseURL = `/static/${digest.digest('hex').slice(0, 16)}`

export default defineConfig({
  define: { __STATIC_BASE__: JSON.stringify(process.env.VITEST ? '' : baseURL) },
  optimizeDeps: { exclude: [typeahead] },
  plugins: process.env.VITEST
    ? []
    : [
        {
          name: 'local-browser-assets',
          apply: 'serve',
          enforce: 'pre',
          config() {
            process.umask(0o077)
            const host = process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS
            return {
              define: { __STATIC_BASE__: JSON.stringify('') },
              server: {
                ws:
                  host && process.env.ORIGIN === `https://${host}`
                    ? { protocol: 'wss', clientPort: 443 }
                    : undefined,
                fs: {
                  // Custom deny replaces Vite's defaults. Protect local SQLite state too.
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
            }
          },
          configureServer(server) {
            server.middlewares.use((req, _res, next) => {
              const url = req.url ?? ''
              const path = url.split('?')[0]!
              const entry = entries.get(path)
              if (entry) req.url = '/' + entry + url.slice(path.length)
              next()
            })
            server.watcher.on('change', (path) => {
              if (path.endsWith('/src/ui/site.css'))
                execFile(process.execPath, ['src/ui/fonts.mjs'], (error) => {
                  if (error) server.config.logger.error(error.message)
                })
            })
          },
        },
        {
          // Keep the picker's native Bluesky query, adding timeout and retry feedback.
          name: 'typeahead-feedback',
          enforce: 'pre',
          transform(code, id) {
            if (!id.endsWith(`/${typeahead}/dist/index.js`)) return
            const request = 'fetch(url, { signal })'
            if (!code.includes(request)) {
              this.error('Review search feedback after updating actor-typeahead')
            }
            return (
              `import { searchHandles } from '/src/client/search.js';\n` +
              code.replace(request, 'searchHandles(url, signal)')
            )
          },
        },
        nitro({
          preset: 'node-server',
          serverDir: './src',
          publicAssets: [
            { dir: 'public', baseURL, maxAge: 31536000 },
            { dir: 'public', baseURL: '/' },
          ],
          compressPublicAssets: true,
          tracingChannel: true,
          experimental: { tracingLogger: process.env.BUILD_TRACE === '1' },
        }),
      ],
  environments: {
    client: {
      build: {
        rolldownOptions: {
          input: [...entries.values()],
          output: { entryFileNames: '[name].js', assetFileNames: '[name][extname]' },
        },
      },
    },
  },
  test: { include: ['test/**/*.test.ts'], maxWorkers: 4, testTimeout: 15000 },
  fmt: {
    singleQuote: true,
    semi: false,
    ignorePatterns: [
      'pnpm-lock.yaml',
      'public/*.svg',
      'public/allo-OFL.txt',
      'public/site.css',
      '.output/**',
      '.nitro/**',
    ],
  },
})
