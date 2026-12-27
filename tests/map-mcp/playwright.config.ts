import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: ["map-mcp.spec.ts", "map-mcp-proposals.spec.ts", "map-mcp-renames.spec.ts", "map-mcp-m3.spec.ts"],
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: "dot",
  use: {
    browserName: "chromium",
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
    locale: "en-US",
    viewport: { width: 1280, height: 720 },
    trace: "off",
    screenshot: "off",
    video: "off"
  }
});
