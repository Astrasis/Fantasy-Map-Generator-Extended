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
  packs: z.array(resourcePackSchema).max(100),
  defaults: textSettingsSchema
});
type LibraryData = z.infer<typeof librarySchema>;
type Storage = Pick<typeof LocalDB, "isSupported" | "get" | "set">;
const snapshot = (settings: TextSettings) => textSettingsSchema.parse({ ...settings, nameCounters: {} });

export class TextResourceLibrary {
  private data?: LibraryData;
  private pending = Promise.resolve();
  private revision = 0;
  private saved = "";
  error = "";
  status: "unavailable" | "saving" | "saved" | "error" = "unavailable";

  constructor(private readonly storage: Storage = LocalDB) {}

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
    return this.saved === JSON.stringify(snapshot(settings));
  }

  pause(): void {
    this.data = undefined;
    this.saved = "";
    this.status = "unavailable";
  }

  async restore(legacy: TextSettings, external = false): Promise<TextSettings | undefined> {
    this.pause();
    try {
      if (!this.storage.isSupported()) throw new Error("IndexedDB is not supported");
      let timer: ReturnType<typeof setTimeout>;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Resource storage timed out")), 4000);
      });
      const stored = await Promise.race([this.storage.get<unknown>(TEXT_LIBRARY_KEY), timeout]).finally(() =>
        clearTimeout(timer)
      );
      if (external && stored === null) throw new Error("Referenced resource library is missing");
      const value =
        stored === null ? { version: 1, packs: structuredClone(legacy.packs), defaults: snapshot(legacy) } : stored;
      const data = librarySchema.parse(value);
      if (!external) data.defaults = snapshot(legacy);
      if (stored === null || !external) await this.write(data);
      this.data = data;
      this.saved = JSON.stringify(data.defaults);
      this.status = "saved";
      this.error = "";
      return structuredClone(data.defaults);
    } catch (error) {
      this.fail(error);
      return undefined;
    }
  }

  private fail(error: unknown): void {
    this.status = "error";
    this.error = error instanceof Error ? error.message : String(error);
  }

  private async write(data: LibraryData): Promise<void> {
    await this.storage.set(TEXT_LIBRARY_KEY, data);
    const verified = librarySchema.parse(await this.storage.get(TEXT_LIBRARY_KEY));
    if (JSON.stringify(verified) !== JSON.stringify(data)) throw new Error("Resource storage verification failed");
  }

  private enqueue(change: (data: LibraryData) => void): Promise<boolean> {
    const task = this.pending.then(async () => {
      if (!this.data) return false;
      const next = structuredClone(this.data);
      change(next);
      const validated = librarySchema.parse(next);
      if (JSON.stringify(validated) === JSON.stringify(this.data)) return false;
      this.status = "saving";
      try {
        await this.write(validated);
        this.data = validated;
        this.saved = JSON.stringify(validated.defaults);
        this.status = "saved";
        this.error = "";
        return true;
      } catch (error) {
        this.fail(error);
        return false;
      }
    });
    this.pending = task.then(
      () => undefined,
      error => {
        this.fail(error);
      }
    );
    return task;
  }

  async saveDefaults(settings: TextSettings): Promise<boolean> {
    const value = snapshot(settings);
    const revision = ++this.revision;
    return this.enqueue(data => {
      if (revision === this.revision) data.defaults = value;
    });
  }

  async install(pack: ResourcePack): Promise<void> {
    const validated = resourcePackSchema.parse(pack);
    await this.enqueue(data => {
      data.packs = [...data.packs.filter(item => item.id !== validated.id), validated];
    });
    if (!this.ready || this.status === "error") throw new Error(this.error || "Resource library is unavailable");
  }

  async remove(id: string): Promise<void> {
    await this.enqueue(data => {
      data.packs = data.packs.filter(pack => pack.id !== id);
    });
    if (!this.ready || this.status === "error") throw new Error(this.error || "Resource library is unavailable");
  }

  preferences(settings: TextSettings): TextSettings {
    return this.isSaved(settings)
      ? { ...settings, packs: [], overrides: {}, entityRules: {}, cultureRules: {}, nameCounters: {} }
      : settings;
  }
}

export const TextLibrary = new TextResourceLibrary();
