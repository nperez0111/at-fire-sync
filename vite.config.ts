import { defineConfig } from 'vite-plus'

export default defineConfig({
  test: {
    include: [
      'test/**/*.test.ts',
      'src/**/*.unit.test.ts',
      'app/**/*.unit.test.ts',
      'shared/**/*.unit.test.ts',
      'packages/client/test/**/*.unit.test.ts',
    ],
    maxWorkers: 4,
    testTimeout: 15000,
  },
  lint: { ignorePatterns: ['.nuxt/**', '.output/**', '.nitro/**'] },
  fmt: {
    singleQuote: true,
    semi: false,
    ignorePatterns: [
      'pnpm-lock.yaml',
      'public/*.svg',
      'public/allo-OFL.txt',
      'app/assets/css/fallback.generated.css',
      '.nuxt/**',
      '.output/**',
      '.nitro/**',
    ],
  },
})
