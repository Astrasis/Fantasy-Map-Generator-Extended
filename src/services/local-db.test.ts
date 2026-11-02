import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultTextSettings, resourcePackSchema } from "@/model/text-resources/schema";

let db: typeof import("./local-db").LocalDB;
beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal("indexedDB", new IDBFactory());
  db = (await import("./local-db")).LocalDB;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("commits a read-change-verify transaction before reporting success", async () => {
  await db.set("value", { count: 0 });
  await Promise.all(
    Array.from({ length: 20 }, () => db.update<{ count: number }>("value", current => ({ count: current!.count + 1 })))
  );
  expect(await db.get("value")).toEqual({ count: 20 });
});

it("merges libraries on separate connections and rejects stale defaults in real IndexedDB transactions", async () => {
  const { TextResourceLibrary } = await import("./text-resource-library");
  const a = new TextResourceLibrary(db);
  vi.resetModules();
  const other = (await import("./local-db")).LocalDB;
  const b = new TextResourceLibrary(other);
  await Promise.all([a.restore(defaultTextSettings()), b.restore(defaultTextSettings())]);
  const resource = resourcePackSchema.parse({
    format: "fmg-text-resources",
    version: 1,
    id: "initial",
    name: "并发测试",
    language: "zh-CN"
  });
  await Promise.all(
    Array.from({ length: 20 }, (_, index) => (index % 2 ? a : b).install({ ...resource, id: `concurrent.${index}` }))
  );
  expect(await a.saveDefaults(defaultTextSettings("zh-CN"))).toBe(true);
  expect(await b.saveDefaults({ ...defaultTextSettings(), packs: [resource] })).toBe(false);
  await b.refresh();
  expect(b.packs()).toHaveLength(20);
  expect(b.defaults()?.contentLanguage).toBe("zh-CN");
  await a.install({ ...resource, id: "concurrent.1", name: "较新版本" });
  await expect(b.remove("concurrent.1")).rejects.toThrow("another window");
  await b.refresh();
  await b.remove("concurrent.1");
  await a.refresh();
  expect(a.packs()).toHaveLength(19);
  expect(a.defaults()?.contentLanguage).toBe("zh-CN");
});

it("rolls back a transaction whose updater rejects the latest data", async () => {
  await db.set("value", "original");
  await expect(
    db.update("value", () => {
      throw new Error("conflict");
    })
  ).rejects.toThrow("conflict");
  expect(await db.get("value")).toBe("original");
});

it("aborts after the put request so a late transaction cannot commit", async () => {
  await db.set("value", "original");
  const controller = new AbortController();
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value, key) {
    const request = put.call(this, value, key);
    controller.abort(new Error("deadline"));
    return request;
  });
  await expect(db.update("value", () => "late", controller.signal)).rejects.toThrow("deadline");
  expect(await db.get("value")).toBe("original");
});

it("aborts when read-back verification disagrees, preserving the previous record", async () => {
  await db.set("value", "original");
  const get = IDBObjectStore.prototype.get;
  let reads = 0;
  const spy = vi.spyOn(IDBObjectStore.prototype, "get").mockImplementation(function (this: IDBObjectStore, key) {
    const request = get.call(this, key);
    if (++reads === 2)
      request.addEventListener("success", () => {
        Object.defineProperty(request, "result", { value: { key, value: "wrong" } });
      });
    return request;
  });
  await expect(db.update("value", () => "new")).rejects.toThrow("verification failed");
  spy.mockRestore();
  expect(await db.get("value")).toBe("original");
});

it("does not start a write when opening completes after cancellation", async () => {
  const database = { transaction: vi.fn(), close: vi.fn() };
  const request = { result: database } as unknown as IDBOpenDBRequest;
  vi.spyOn(indexedDB, "open").mockReturnValue(request);
  const controller = new AbortController();
  const saving = db.set("value", "late", controller.signal);
  controller.abort(new Error("deadline"));
  await expect(saving).rejects.toThrow("deadline");
  request.onsuccess?.call(request, new Event("success"));
  await Promise.resolve();
  expect(database.transaction).not.toHaveBeenCalled();
});

it("retries a cancelled stuck open and closes the old connection if it arrives later", async () => {
  const old = { transaction: vi.fn(), close: vi.fn() };
  const request = { result: old } as unknown as IDBOpenDBRequest;
  vi.spyOn(indexedDB, "open").mockReturnValueOnce(request);
  const controller = new AbortController();
  const saving = db.set("value", "late", controller.signal);
  controller.abort(new Error("deadline"));
  await expect(saving).rejects.toThrow("deadline");
  await db.set("value", "retried");
  request.onsuccess?.call(request, new Event("success"));
  expect(old.close).toHaveBeenCalledOnce();
  expect(old.transaction).not.toHaveBeenCalled();
  expect(await db.get("value")).toBe("retried");
});

it("closes an abandoned blocked connection and permits a later retry", async () => {
  const close = vi.fn();
  const request = { result: { close }, error: null } as unknown as IDBOpenDBRequest;
  const open = vi.spyOn(indexedDB, "open").mockReturnValueOnce(request);
  const loading = db.get("value");
  request.onblocked?.call(request, new Event("blocked") as IDBVersionChangeEvent);
  await expect(loading).rejects.toThrow("blocked");
  request.onsuccess?.call(request, new Event("success"));
  expect(close).toHaveBeenCalledOnce();
  open.mockRestore();
  await db.set("value", "retried");
  expect(await db.get("value")).toBe("retried");
});
