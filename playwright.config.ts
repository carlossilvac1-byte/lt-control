import { defineConfig } from '@playwright/test';

const env = { VITE_SUPABASE_URL: 'http://localhost:54321', VITE_SUPABASE_ANON_KEY: 'chave-de-teste' };
export default defineConfig({
  testDir: 'tests/e2e', workers: 1, timeout: 60_000, reporter: 'list',
  use: { baseURL: 'http://localhost:4173', viewport: { width: 1366, height: 768 }, locale: 'pt-BR', timezoneId: 'America/Fortaleza',
    launchOptions: { executablePath: process.env.CHROME_PATH || undefined } },
  webServer: [
    { command: 'node tests/e2e/gateway.mjs', url: 'http://localhost:54321/pronto', timeout: 60_000 },
    { command: 'npx vite build --outDir node_modules/.e2e && npx vite preview --outDir node_modules/.e2e --port 4173 --strictPort', url: 'http://localhost:4173', env, timeout: 90_000 },
  ],
});
