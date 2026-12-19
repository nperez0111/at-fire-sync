import vue from '@vitejs/plugin-vue'
import { playwright } from '@vitest/browser-playwright'
import Unimport from 'unimport/unplugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Provide Vue's auto-imports without starting the Nuxt application.
  plugins: [vue(), Unimport.vite({ presets: ['vue'] })],
  test: {
    include: ['app/**/*.browser.test.ts'],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: 'chromium' }],
    },
  },
})
