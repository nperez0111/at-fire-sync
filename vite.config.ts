import { defineConfig } from 'vite-plus'
import { nitro } from 'nitro/vite'

const typeahead = '@substrate-system/actor-typeahead'

export default defineConfig({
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
    ignorePatterns: ['pnpm-lock.yaml', 'public/*.svg', 'src/ui/OFL.txt', '.output/**', '.nitro/**'],
  },
})
