import { defineConfig } from 'vite-plus'
import { nitro } from 'nitro/vite'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'

const typeahead = '@substrate-system/actor-typeahead'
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
