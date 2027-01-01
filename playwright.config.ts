import { defineConfig, devices } from "@playwright/test";

const ci = (globalThis as typeof globalThis & { process?: { env: { CI?: string } } }).process?.env.CI;
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  timeout: 180000,
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "off",
    video: "off",
    screenshot: "off",
    launchOptions: {
      args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist",
        ...(ci ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : []),
      ],
    },
  },
  webServer: {
    command: "npm run preview",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: true,
    timeout: 120000,
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        channel: ci ? "chromium" : "chrome",
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
});
