import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'

const baseURL = 'http://127.0.0.1:3180'
const supabaseKey = process.env.ONS_E2E_SUPABASE_KEY

if (!supabaseKey) {
  throw new Error('Set ONS_E2E_SUPABASE_KEY to the local Supabase publishable key')
}

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.e2e.ts',
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: { ...devices['Desktop Chrome'], baseURL, locale: 'en-GB' },
  webServer: {
    command: 'node .output/server/index.mjs',
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    url: `${baseURL}/api/health`,
    timeout: 30_000,
    env: {
      NITRO_HOST: '127.0.0.1',
      NITRO_PORT: '3180',
      NUXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      NUXT_PUBLIC_SUPABASE_KEY: supabaseKey,
    },
  },
})
