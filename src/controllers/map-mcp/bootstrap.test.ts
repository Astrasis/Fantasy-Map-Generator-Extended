// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { boot, initMapMcp } = vi.hoisted(() => ({ boot: vi.fn(), initMapMcp: vi.fn() }));
vi.mock("@/app", () => ({ boot }));
vi.mock("./panel", () => ({ initMapMcp }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["http://127.0.0.1:8787/?mcp=1", true],
  ["http://127.0.0.1:8787/?seed=42&mcp=1", true],
  ["http://localhost:5173/?mcp=1", true],
  ["http://localhost:5173/Fantasy-Map-Generator/?mcp=1&seed=7", true],
  ["http://127.0.0.1:8787/", false],
  ["http://127.0.0.1:8787/?mcp=0", false],
  ["http://127.0.0.1:8787/?mcp=1&mcp=0", false],
  ["https://127.0.0.1/?mcp=1", false],
  ["https://localhost/?mcp=1", false],
  ["http://example.com/?mcp=1", false]
])("boots with the opt-in pairing controls only on loopback HTTP URLs: %s", async (url, enabled) => {
  vi.stubGlobal("window", { location: new URL(url) });
  await import("@/main");
  await vi.waitFor(() => expect(boot).toHaveBeenCalledOnce());
  expect(initMapMcp).toHaveBeenCalledTimes(enabled ? 1 : 0);
  if (enabled) expect(initMapMcp).toHaveBeenCalledBefore(boot);
});
