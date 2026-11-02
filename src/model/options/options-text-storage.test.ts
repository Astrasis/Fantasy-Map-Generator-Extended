// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultTextSettings, resourcePackSchema } from "@/model/text-resources/schema";
import { LocalDB } from "@/services/local-db";
import { TEXT_LIBRARY_KEY, TextLibrary } from "@/services/text-resource-library";
import { Options } from "./options-model";
import { OPTIONS_STORAGE_KEY } from "./options-storage";

const settings = () => {
  const text = defaultTextSettings("zh-CN");
  text.packs = [
    resourcePackSchema.parse({
      format: "fmg-text-resources",
      version: 1,
      id: "stored",
      name: "Stored",
      language: "zh-CN",
      terms: { "biome.tundra": "保存的冻原" }
    })
  ];
  return text;
};
let stored: Map<string, unknown>;

beforeEach(() => {
  localStorage.clear();
  stored = new Map();
  vi.spyOn(LocalDB, "isSupported").mockReturnValue(true);
  vi.spyOn(LocalDB, "get").mockImplementation(async <T>(key: string) => (stored.get(key) ?? null) as T);
  vi.spyOn(LocalDB, "set").mockImplementation(async (key, value) => {
    stored.set(key, structuredClone(value));
  });
  vi.spyOn(LocalDB, "update").mockImplementation(async <T>(key: string, change: (current: T | null) => T) => {
    const next = change((stored.get(key) ?? null) as T | null);
    stored.set(key, structuredClone(next));
    return next;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("retries a failed first migration using the complete local settings", async () => {
  const text = settings();
  localStorage.setItem(OPTIONS_STORAGE_KEY, JSON.stringify({ map: { textResources: text } }));
  vi.mocked(LocalDB.update).mockRejectedValueOnce(new Error("Quota exceeded"));
  Options.restore();
  await Options.restoreTextResources();
  expect(TextLibrary.ready).toBe(false);
  expect(JSON.parse(localStorage.getItem(OPTIONS_STORAGE_KEY)!).map.textResources.packs).toEqual(text.packs);
  await Options.retryTextResources();
  expect(TextLibrary.isSaved(text)).toBe(true);
  expect(JSON.parse(localStorage.getItem(OPTIONS_STORAGE_KEY)!).map.textResourcesReference).toBe("indexeddb");
  expect(TextLibrary.defaults()?.packs).toEqual(text.packs);
});

it("recovers an unreadable referenced library without silently replacing the map or stored defaults", async () => {
  const text = settings();
  stored.set(TEXT_LIBRARY_KEY, { version: 1, packs: [], defaults: text });
  const original = JSON.stringify({
    map: { textResources: { ...text, packs: [] }, textResourcesReference: "indexeddb" }
  });
  localStorage.setItem(OPTIONS_STORAGE_KEY, original);
  vi.mocked(LocalDB.get).mockRejectedValueOnce(new Error("Temporarily unavailable"));
  Options.restore();
  await Options.restoreTextResources();
  expect(TextLibrary.ready).toBe(false);
  await Options.retryTextResources();
  Options.persist();
  expect(options.map.textResources.packs).toEqual([]);
  expect(localStorage.getItem(OPTIONS_STORAGE_KEY)).toBe(original);
  expect(TextLibrary.defaults()?.packs).toEqual(text.packs);
  expect(LocalDB.update).not.toHaveBeenCalled();

  options.map.textResources = TextLibrary.defaults()!;
  Options.acceptTextResources();
  expect(TextLibrary.isSaved(options.map.textResources)).toBe(true);
  expect(JSON.parse(localStorage.getItem(OPTIONS_STORAGE_KEY)!).map.textResourcesReference).toBe("indexeddb");
});
