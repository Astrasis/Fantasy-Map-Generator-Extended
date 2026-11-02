import { defineConfig, devices } from "@playwright/test";
import original from "./playwright.config";

export default defineConfig({
  ...original,
  testMatch: ["text-resources.spec.ts", "text-fonts.spec.ts"],
  timeout: 90000,
  reporter: [["html", { open: "never" }], ["list"]],
  use: { ...original.use, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    ...original.projects!,
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } }
  ]
});
