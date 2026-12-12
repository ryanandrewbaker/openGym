import { defineConfig } from "@playwright/test";

const e2eApiTarget = process.env.OPENGYM_E2E_API_BASE || "http://127.0.0.1:3099";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "on-first-retry",
  },
  webServer: [
    {
      command: "node e2e/helpers/start-test-api.mjs",
      url: `${e2eApiTarget}/api/config`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: "npm run build && npm run preview -- --host 127.0.0.1 --port 4173",
      url: "http://127.0.0.1:4173",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        ...process.env,
        API_TARGET: e2eApiTarget,
        VITE_LIFEPILOT_ALLOWED_ORIGINS:
          "https://lifepilot.mrbakes.au,http://localhost:3000,http://127.0.0.1:3000,http://127.0.0.1:4173",
      },
    },
  ],
});