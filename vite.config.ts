import { defineConfig } from 'vite-plus'
import { nitro } from 'nitro/vite'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'

const typeahead = '@substrate-system/actor-typeahead'
// Only public, build-time files get immutable URLs. Account HTML stays private.
const digest = createHash('sha256')
for (const name of readdirSync('public').sort()) {
  digest.update(name).update(readFileSync(`public/${name}`))
}
const baseURL = `/static/${digest.digest('hex').slice(0, 16)}`

export default defineConfig({
  define: { __STATIC_BASE__: JSON.stringify(process.env.VITEST ? '' : baseURL) },
  optimizeDeps: { exclude: [typeahead] },
  plugins: process.env.VITEST
    ? []
    : [
        {
          // Upstream exposes the host, but hardcodes the Bluesky method and fetch options.
          name: 'waow-typeahead',
          enforce: 'pre',
          transform(code, id) {
            if (!id.endsWith(`/${typeahead}/dist/index.js`)) return
            const method = 'xrpc/app.bsky.actor.searchActorsTypeahead'
            const request = 'fetch(url, { signal })'
            if (!code.includes(method) || !code.includes(request)) {
              this.error('Review the Waow integration after updating actor-typeahead')
            }
            return (
              `import { searchHandles } from '/src/client/search.js';\n` +
              code
                .replace(method, 'xrpc/tech.waow.typeahead.searchActors')
                .replace(request, 'searchHandles(url, signal)')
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
          input: [
            'src/client/signin.js',
            'src/client/verify.js',
            'src/client/typeahead.js',
            'src/client/typeahead.css',
          ],
          output: { entryFileNames: '[name].js', assetFileNames: '[name][extname]' },
        },
      },
    },
  },
  test: { include: ['test/**/*.test.ts'] },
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
