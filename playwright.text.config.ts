import { defineConfig, devices } from "@playwright/test";
import original from "./playwright.config";

export default defineConfig({
  ...original,
  testMatch: ["text-resources.spec.ts", "text-fonts.spec.ts"],
  timeout: 90000,
  projects: [
    ...original.projects!,
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } }
  ]
});
