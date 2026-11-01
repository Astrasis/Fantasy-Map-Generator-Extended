import { beforeEach, expect, it, vi } from "vitest";
import { defaultTextSettings, resourcePackSchema } from "@/model/text-resources/schema";
import { TEXT_LIBRARY_KEY, TextResourceLibrary } from "./text-resource-library";

const pack = resourcePackSchema.parse({
  format: "fmg-text-resources",
  version: 1,
  id: "test",
  name: "测试",
  language: "zh-CN",
  terms: { "biome.tundra": "冻原" }
});
let values: Map<string, unknown>;
let storage: {
  isSupported: () => boolean;
  get: <T>(key: string) => Promise<T | null>;
  set: (key: string, value: unknown) => Promise<void>;
};
beforeEach(() => {
  values = new Map();
  storage = {
    isSupported: () => true,
    get: async <T>(key: string) => structuredClone(values.get(key) ?? null) as T | null,
    set: async (key, value) => {
      values.set(key, structuredClone(value));
    }
  };
});

it("verifies migration before replacing the browser's resource bodies", async () => {
  const settings = { ...defaultTextSettings("zh-CN"), packs: [pack] };
  const library = new TextResourceLibrary(storage);
  expect(library.preferences(settings).packs).toHaveLength(1);
  await library.restore(settings);
  expect(library.preferences(settings).packs).toEqual([]);
  expect(library.packs()).toEqual([pack]);
  expect(settings.packs).toEqual([pack]);
  const fresh = new TextResourceLibrary(storage);
  expect((await fresh.restore(defaultTextSettings(), true))?.packs).toEqual([pack]);
});

it("retains source data after failed migration or failed verification", async () => {
  storage.set = async () => {
    throw new Error("QuotaExceededError");
  };
  const settings = { ...defaultTextSettings(), packs: [pack] };
  const library = new TextResourceLibrary(storage);
  expect(await library.restore(settings)).toBeUndefined();
  expect(library.preferences(settings).packs).toEqual([pack]);
  expect(library.status).toBe("error");
  storage.set = async () => {};
  expect(await library.restore(settings)).toBeUndefined();
  expect(library.error).toBeTruthy();
});

it("keeps map snapshots separate from the installed local library", async () => {
  const library = new TextResourceLibrary(storage);
  const settings = defaultTextSettings();
  await library.restore(settings);
  settings.packs = [pack];
  await library.saveDefaults(settings);
  expect(library.packs()).toEqual([]);
  await library.install(pack);
  await library.remove(pack.id);
  expect(settings.packs).toEqual([pack]);
  expect(library.isSaved(settings)).toBe(true);
});

it("keeps the last unsynchronized localStorage snapshot after an interrupted write", async () => {
  const library = new TextResourceLibrary(storage);
  await library.restore(defaultTextSettings());
  const unsaved = { ...defaultTextSettings("zh-CN"), packs: [pack] };
  const afterCrash = new TextResourceLibrary(storage);
  expect((await afterCrash.restore(unsaved, false))?.packs).toEqual([pack]);
});

it("serializes writes, retries failures and refuses to claim an unsaved snapshot is stored", async () => {
  const library = new TextResourceLibrary(storage);
  await library.restore(defaultTextSettings());
  const set = storage.set;
  const settings = { ...defaultTextSettings("zh-CN"), packs: [pack] };
  storage.set = async () => {
    throw new Error("aborted");
  };
  expect(await library.saveDefaults(settings)).toBe(false);
  expect(library.isSaved(settings)).toBe(false);
  storage.set = set;
  await Promise.all([library.install(pack), library.saveDefaults(settings)]);
  expect(library.isSaved(settings)).toBe(true);
  expect(library.packs()).toEqual([pack]);
  expect(values.has(TEXT_LIBRARY_KEY)).toBe(true);
});

it("preserves a reference when the external library has disappeared", async () => {
  const library = new TextResourceLibrary(storage);
  const settings = defaultTextSettings("zh-CN");
  await library.restore(settings);
  values.clear();
  const set = vi.spyOn(storage, "set");
  expect(await library.restore(settings, true)).toBeUndefined();
  expect(library.ready).toBe(false);
  expect(library.isSaved(settings)).toBe(false);
  expect(library.error).toContain("missing");
  expect(set).not.toHaveBeenCalled();
});

it("times out without overwriting an inaccessible library", async () => {
  vi.useFakeTimers();
  storage.get = () => new Promise(() => {});
  const set = vi.spyOn(storage, "set");
  const library = new TextResourceLibrary(storage);
  const restoring = library.restore(defaultTextSettings());
  await vi.advanceTimersByTimeAsync(4500);
  await restoring;
  expect(set).not.toHaveBeenCalled();
  expect(library.ready).toBe(false);
  vi.useRealTimers();
});
