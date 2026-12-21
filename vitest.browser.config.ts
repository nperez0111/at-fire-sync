import vue from '@vitejs/plugin-vue'
import { playwright } from '@vitest/browser-playwright'
import Unimport from 'unimport/unplugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  tsconfig: './tsconfig.standalone.json',
  optimizeDeps: { include: ['vue/server-renderer'] },
  // Provide Vue's auto-imports without starting the Nuxt application.
  plugins: [vue(), Unimport.vite({ presets: ['vue'] })],
  test: {
    include: ['app/**/*.browser.test.ts'],
    expect: { poll: { interval: 8 } },
    fileParallelism: Boolean(process.env.GITHUB_ACTIONS),
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright(),
      instances: [{ browser: 'chromium' }],
    },
  },
})
