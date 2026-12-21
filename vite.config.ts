import { defineConfig } from 'vite-plus'

const ci = Boolean(process.env.GITHUB_ACTIONS)

export default defineConfig({
  // The root tsconfig references generated .nuxt files that tests don't need.
  tsconfig: './tsconfig.standalone.json',
  test: {
    include: [
      'test/**/*.test.ts',
      'src/**/*.unit.test.ts',
      'app/**/*.unit.test.ts',
      'shared/**/*.unit.test.ts',
      'packages/client/test/**/*.unit.test.ts',
    ],
    // Load the HTTP harness once locally. CI still checks each file in isolation.
    maxWorkers: ci ? 4 : 1,
    isolate: ci,
    restoreMocks: true,
    unstubGlobals: true,
    expect: { poll: { interval: 8 } },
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
