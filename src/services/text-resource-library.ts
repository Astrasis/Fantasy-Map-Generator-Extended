import { z } from "zod";
import {
  type ResourcePack,
  resourcePackSchema,
  type TextSettings,
  textSettingsSchema
} from "@/model/text-resources/schema";
import { LocalDB } from "./local-db";

export const TEXT_LIBRARY_KEY = "fmg-text-library-v1";
const librarySchema = z.object({
  version: z.literal(1),
  revision: z.number().int().nonnegative().default(0),
  defaultsRevision: z.number().int().nonnegative().default(0),
  packs: z.array(resourcePackSchema).max(100),
  defaults: textSettingsSchema
});
type LibraryData = z.infer<typeof librarySchema>;
type Storage = Pick<typeof LocalDB, "isSupported" | "get" | "update">;
const snapshot = (settings: TextSettings) => textSettingsSchema.parse({ ...settings, nameCounters: {} });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const conflict = () =>
  new Error("Resource library changed in another window. Refresh the library and review before retrying.");

export class TextResourceLibrary {
  private data?: LibraryData;
  private pending = Promise.resolve();
  private session = 0;
  private defaultsRequest = 0;
  private defaultsRevision = 0;
  private reviewedPacks = new Map<string, ResourcePack>();
  private invalidated = 0;
  private active?: AbortController;
  private saved = "";
  error = "";
  status: "unavailable" | "saving" | "saved" | "stale" | "error" = "unavailable";

  constructor(
    private readonly storage: Storage = LocalDB,
    private readonly announce: (revision: number) => void = () => {}
  ) {}

  get ready(): boolean {
    return !!this.data;
  }
  packs(): ResourcePack[] {
    return structuredClone(this.data?.packs ?? []);
  }
  defaults(): TextSettings | undefined {
    return this.data && structuredClone(this.data.defaults);
  }
  isSaved(settings: TextSettings): boolean {
    return this.status === "saved" && this.saved === JSON.stringify(snapshot(settings));
  }

  invalidate(revision: number): void {
    this.invalidated = Math.max(this.invalidated, revision);
    if (!this.data || revision <= this.data.revision) return;
    this.saved = "";
    this.status = "stale";
  }

  pause(): void {
    this.session++;
    this.active?.abort(new Error("Resource operation cancelled"));
    this.pending = Promise.resolve();
    this.data = undefined;
    this.invalidated = 0;
    this.saved = "";
    this.status = "unavailable";
  }

  private async deadline<T>(action: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    this.active = controller;
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(new Error("Resource storage timed out")), 4000);
    let abort: () => void = () => {};
    try {
      return await Promise.race([
        Promise.resolve().then(() => {
          signal.throwIfAborted();
          return action(signal);
        }),
        new Promise<never>((_, reject) => {
          abort = () => reject(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
        })
      ]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (this.active === controller) this.active = undefined;
    }
  }

  async restore(legacy: TextSettings, external = false): Promise<TextSettings | undefined> {
    this.pause();
    const session = this.session;
    try {
      if (!this.storage.isSupported()) throw new Error("IndexedDB is not supported");
      const data = await this.deadline(async signal => {
        const stored = await this.storage.get<unknown>(TEXT_LIBRARY_KEY, signal);
        signal.throwIfAborted();
        if (external && stored === null) throw new Error("Referenced resource library is missing");
        if (stored !== null) return librarySchema.parse(stored);
        const initial = librarySchema.parse({ version: 1, packs: legacy.packs, defaults: snapshot(legacy) });
        return librarySchema.parse(
          await this.storage.update<unknown>(
            TEXT_LIBRARY_KEY,
            current => {
              signal.throwIfAborted();
              return current === null ? initial : librarySchema.parse(current);
            },
            signal
          )
        );
      });
      if (session !== this.session) return undefined;
      this.accept(data, true, true);
      return structuredClone(external ? data.defaults : legacy);
    } catch (error) {
      if (session === this.session) this.fail(error);
      return undefined;
    }
  }

  async refresh(): Promise<void> {
    const session = this.session;
    const task = this.pending.then(async () => {
      if (session !== this.session) return;
      try {
        const data = await this.deadline(async signal =>
          librarySchema.parse(await this.storage.get(TEXT_LIBRARY_KEY, signal))
        );
        if (session === this.session) this.accept(data, true, true);
      } catch (error) {
        if (session === this.session) this.fail(error);
        throw error;
      }
    });
    this.pending = task.catch(() => {});
    return task;
  }

  private accept(data: LibraryData, reviewDefaults = false, reviewPacks = false): void {
    this.data = data;
    if (reviewDefaults) this.defaultsRevision = data.defaultsRevision;
    if (reviewPacks) this.reviewedPacks = new Map(data.packs.map(pack => [pack.id, pack]));
    this.saved = JSON.stringify(data.defaults);
    this.status = data.revision < this.invalidated ? "stale" : "saved";
    this.error = "";
  }

  private fail(error: unknown): void {
    this.saved = "";
    this.status = "error";
    this.error = error instanceof Error ? error.message : String(error);
  }

  private enqueue(change: (latest: LibraryData) => boolean, defaults = false): Promise<boolean> {
    const session = this.session;
    const task = this.pending.then(async () => {
      if (session !== this.session || !this.data) return false;
      let applied = false;
      this.status = "saving";
      try {
        const data = await this.deadline(async signal =>
          librarySchema.parse(
            await this.storage.update<unknown>(
              TEXT_LIBRARY_KEY,
              current => {
                signal.throwIfAborted();
                if (current === null) throw new Error("Referenced resource library is missing");
                const latest = librarySchema.parse(current);
                const before = JSON.stringify(latest);
                applied = change(latest);
                if (JSON.stringify(latest) !== before) latest.revision++;
                return librarySchema.parse(latest);
              },
              signal
            )
          )
        );
        if (session !== this.session) return false;
        this.accept(data, defaults && applied);
        this.announce(data.revision);
        return applied;
      } catch (error) {
        if (session === this.session) this.fail(error);
        return false;
      }
    });
    this.pending = task.then(() => {});
    return task;
  }

  async saveDefaults(settings: TextSettings): Promise<boolean> {
    const value = snapshot(settings);
    const request = ++this.defaultsRequest;
    return this.enqueue(data => {
      if (request !== this.defaultsRequest) return false;
      if (same(data.defaults, value)) return true;
      if (data.defaultsRevision !== this.defaultsRevision) throw conflict();
      data.defaults = value;
      data.defaultsRevision++;
      return true;
    }, true);
  }

  async install(pack: ResourcePack): Promise<void> {
    const validated = resourcePackSchema.parse(pack);
    const saved = await this.enqueue(data => {
      const current = data.packs.find(item => item.id === validated.id);
      if (same(current, validated)) return true;
      if (!same(current, this.reviewedPacks.get(validated.id))) throw conflict();
      data.packs = [...data.packs.filter(item => item.id !== validated.id), validated];
      return true;
    });
    if (!saved) throw new Error(this.error || "Resource library is unavailable");
    this.reviewedPacks.set(validated.id, validated);
  }

  async remove(id: string): Promise<void> {
    const saved = await this.enqueue(data => {
      const current = data.packs.find(item => item.id === id);
      if (!current) return true;
      if (!same(current, this.reviewedPacks.get(id))) throw conflict();
      data.packs = data.packs.filter(pack => pack.id !== id);
      return true;
    });
    if (!saved) throw new Error(this.error || "Resource library is unavailable");
    this.reviewedPacks.delete(id);
  }

  preferences(settings: TextSettings): TextSettings {
    return this.isSaved(settings)
      ? { ...settings, packs: [], overrides: {}, entityRules: {}, cultureRules: {}, nameCounters: {} }
      : settings;
  }
}

const channel =
  typeof window !== "undefined" &&
  typeof window.document?.createElement === "function" &&
  typeof window.BroadcastChannel === "function"
    ? new window.BroadcastChannel(TEXT_LIBRARY_KEY)
    : undefined;
export const TextLibrary = new TextResourceLibrary(LocalDB, revision => channel?.postMessage(revision));
if (channel)
  channel.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (typeof data === "number" && Number.isSafeInteger(data) && data >= 0) TextLibrary.invalidate(data);
  };
