import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultTextSettings, resourcePackSchema } from "@/model/text-resources/schema";
import type { LocalDB } from "./local-db";
import { TextResourceLibrary } from "./text-resource-library";

const pack = resourcePackSchema.parse({
  format: "fmg-text-resources",
  version: 1,
  id: "test",
  name: "测试",
  language: "zh-CN",
  terms: { "biome.tundra": "冻原" }
});
let values: Map<string, unknown>;
let storage: Pick<typeof LocalDB, "isSupported" | "get" | "update">;
beforeEach(() => {
  values = new Map();
  let pending = Promise.resolve();
  storage = {
    isSupported: () => true,
    get: async <T>(key: string) => structuredClone(values.get(key) ?? null) as T | null,
    update: <T>(key: string, change: (current: T | null) => T, signal?: AbortSignal) => {
      const task = pending.then(() => {
        signal?.throwIfAborted();
        const next = change(structuredClone(values.get(key) ?? null) as T | null);
        values.set(key, structuredClone(next));
        return structuredClone(next);
      });
      pending = task.then(
        () => {},
        () => {}
      );
      return task;
    }
  };
});
afterEach(() => vi.useRealTimers());

it("migrates and verifies before removing the complete local snapshot", async () => {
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

it("retains source data when a migration transaction fails", async () => {
  storage.update = async () => {
    throw new Error("QuotaExceededError");
  };
  const settings = { ...defaultTextSettings(), packs: [pack] };
  const library = new TextResourceLibrary(storage);
  expect(await library.restore(settings)).toBeUndefined();
  expect(library.preferences(settings).packs).toEqual([pack]);
  expect(library.status).toBe("error");
});

it("keeps map snapshots separate from installed packs", async () => {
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

it("preserves an unsynchronized full snapshot without overwriting newer defaults during restore", async () => {
  const library = new TextResourceLibrary(storage);
  await library.restore(defaultTextSettings());
  const unsaved = { ...defaultTextSettings("zh-CN"), packs: [pack] };
  const fresh = new TextResourceLibrary(storage);
  expect((await fresh.restore(unsaved, false))?.packs).toEqual([pack]);
  expect(fresh.isSaved(unsaved)).toBe(false);
  expect(fresh.defaults()?.packs).toEqual([]);
});

it("retries a failed write and coalesces queued default settings", async () => {
  const library = new TextResourceLibrary(storage);
  await library.restore(defaultTextSettings());
  const update = storage.update;
  const settings = { ...defaultTextSettings("zh-CN"), packs: [pack] };
  storage.update = async () => {
    throw new Error("aborted");
  };
  expect(await library.saveDefaults(settings)).toBe(false);
  expect(library.isSaved(settings)).toBe(false);
  storage.update = update;
  const results = await Promise.all([
    library.saveDefaults(defaultTextSettings("en")),
    library.saveDefaults(settings),
    library.install(pack)
  ]);
  expect(results.slice(0, 2)).toEqual([false, true]);
  expect(library.isSaved(settings)).toBe(true);
  expect(library.packs()).toEqual([pack]);
});

it("preserves the reference if an external library is missing", async () => {
  const library = new TextResourceLibrary(storage);
  const update = vi.spyOn(storage, "update");
  expect(await library.restore(defaultTextSettings(), true)).toBeUndefined();
  expect(library.ready).toBe(false);
  expect(library.error).toContain("missing");
  expect(update).not.toHaveBeenCalled();
});

it("merges independent installs and keeps the other window's defaults", async () => {
  const a = new TextResourceLibrary(storage);
  const b = new TextResourceLibrary(storage);
  await a.restore(defaultTextSettings());
  await b.restore(defaultTextSettings(), true);
  const settings = { ...defaultTextSettings("zh-CN"), packs: [pack] };
  await a.saveDefaults(settings);
  await Promise.all([a.install(pack), b.install({ ...pack, id: "second" })]);
  const c = new TextResourceLibrary(storage);
  expect(await c.restore(defaultTextSettings(), true)).toEqual(settings);
  expect(
    c
      .packs()
      .map(pack => pack.id)
      .sort()
  ).toEqual(["second", "test"]);
});

it("does not accept newer defaults merely by installing an unrelated pack", async () => {
  const a = new TextResourceLibrary(storage);
  const b = new TextResourceLibrary(storage);
  await a.restore(defaultTextSettings());
  await b.restore(defaultTextSettings(), true);
  await a.saveDefaults(defaultTextSettings("zh-CN"));
  await b.install(pack);
  expect(await b.saveDefaults(defaultTextSettings())).toBe(false);
  expect(b.error).toContain("another window");
  const fresh = new TextResourceLibrary(storage);
  expect((await fresh.restore(defaultTextSettings(), true))?.contentLanguage).toBe("zh-CN");
});

it("rejects stale edits and deletes of the same pack until explicitly refreshed", async () => {
  const a = new TextResourceLibrary(storage);
  const b = new TextResourceLibrary(storage);
  await a.restore({ ...defaultTextSettings(), packs: [pack] });
  await b.restore(defaultTextSettings(), true);
  await a.install({ ...pack, name: "新名称" });
  await expect(b.install({ ...pack, name: "旧页编辑" })).rejects.toThrow("another window");
  await expect(b.remove(pack.id)).rejects.toThrow("another window");
  await b.refresh();
  expect(b.packs()[0].name).toBe("新名称");
  await b.remove(pack.id);
  await expect(a.install({ ...pack, name: "删除后的旧编辑" })).rejects.toThrow("another window");
});

it("does not accept another pack edit merely by installing an unrelated pack", async () => {
  const a = new TextResourceLibrary(storage);
  const b = new TextResourceLibrary(storage);
  await a.restore({ ...defaultTextSettings(), packs: [pack] });
  await b.restore(defaultTextSettings(), true);
  await a.install({ ...pack, name: "远端编辑" });
  await b.install({ ...pack, id: "unrelated" });
  await expect(b.install({ ...pack, name: "旧草稿" })).rejects.toThrow("another window");
  await b.refresh();
  await b.install({ ...pack, name: "已确认替换" });
});

it("detects conflicting default settings and retains the caller's full snapshot", async () => {
  const a = new TextResourceLibrary(storage);
  const b = new TextResourceLibrary(storage);
  await a.restore(defaultTextSettings());
  await b.restore(defaultTextSettings(), true);
  await a.saveDefaults(defaultTextSettings("zh-CN"));
  const edits = { ...defaultTextSettings(), packs: [pack] };
  expect(await b.saveDefaults(edits)).toBe(false);
  expect(b.error).toContain("another window");
  expect(b.preferences(edits)).toEqual(edits);
  await b.refresh();
  expect(await b.saveDefaults(edits)).toBe(true);
});

it("invalidates an old saved claim when another window announces a revision", async () => {
  const settings = defaultTextSettings();
  const a = new TextResourceLibrary(storage);
  const b = new TextResourceLibrary(storage, revision => a.invalidate(revision));
  await a.restore(settings);
  await b.restore(settings, true);
  expect(a.isSaved(settings)).toBe(true);
  await b.install(pack);
  expect(a.status).toBe("stale");
  expect(a.isSaved(settings)).toBe(false);
  await a.refresh();
  expect(a.isSaved(settings)).toBe(true);
});

it.each(["get", "update"] as const)("bounds a stuck %s during migration and ignores its late result", async method => {
  vi.useFakeTimers();
  let finish: (() => void) | undefined;
  const original = storage[method];
  if (method === "get")
    storage.get = <T>() =>
      new Promise<T | null>(resolve => {
        finish = () => resolve(null);
      });
  else
    storage.update = <T>(_key: string, change: (current: T | null) => T) =>
      new Promise<T>(resolve => {
        finish = () => {
          try {
            resolve(change(null));
          } catch {
            /* cancelled before mutation */
          }
        };
      });
  const settings = { ...defaultTextSettings(), packs: [pack] };
  const library = new TextResourceLibrary(storage);
  const restoring = library.restore(settings);
  await vi.advanceTimersByTimeAsync(4100);
  expect(await restoring).toBeUndefined();
  expect(library.error).toContain("timed out");
  expect(library.preferences(settings).packs).toEqual([pack]);
  finish?.();
  if (method === "get") storage.get = original as typeof storage.get;
  else storage.update = original as typeof storage.update;
  await library.restore(settings);
  expect(library.isSaved(settings)).toBe(true);
});

it("releases the queue after a timed-out save and cancels obsolete sessions", async () => {
  vi.useFakeTimers();
  const library = new TextResourceLibrary(storage);
  await library.restore(defaultTextSettings());
  const update = storage.update;
  storage.update = () => new Promise(() => {});
  const saving = library.saveDefaults(defaultTextSettings("zh-CN"));
  await vi.advanceTimersByTimeAsync(4100);
  expect(await saving).toBe(false);
  storage.update = update;
  expect(await library.saveDefaults(defaultTextSettings("zh-CN"))).toBe(true);
  storage.update = () => new Promise(() => {});
  const obsolete = library.saveDefaults(defaultTextSettings());
  await vi.advanceTimersByTimeAsync(1);
  library.pause();
  expect(await obsolete).toBe(false);
  expect(library.status).toBe("unavailable");
});
