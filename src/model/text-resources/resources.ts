import Alea from "alea";
import english from "@/data/text-resources/en.json";
import chinese from "@/data/text-resources/zh-CN.json";
import { generateLexiconName, type LegacyGenerator, type RandomSource, weighted } from "./name-engine";
import {
  defaultTextSettings,
  type Lexicon,
  type NameEntity,
  type NamingRule,
  type ResourcePack,
  resourcePackSchema,
  type TextSettings
} from "./schema";

export type TextValues = Record<string, string | number | { term: string; fallback?: string }>;

interface TextBinding {
  id: string;
  values: TextValues;
  fallback: string;
  last: string;
}
interface TextEntity {
  textResources?: Record<string, TextBinding>;
}
export interface NameRequest {
  entity: NameEntity;
  id?: number | string;
  culture?: number;
  rule?: NamingRule;
}

const builtins: ResourcePack[] = [english, chinese].map(pack => resourcePackSchema.parse(pack));
const legacySettings = defaultTextSettings();
export const textKey = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
const matches = (a: string, b: string): boolean => a === b || a.split("-")[0] === b.split("-")[0];

class TextResourceManager {
  private used = new Map<string, Set<string>>();
  readonly missing = new Set<string>();

  get settings(): TextSettings {
    return typeof options === "undefined" ? legacySettings : (options.map?.textResources ?? legacySettings);
  }

  get language(): string {
    return this.settings.contentLanguage;
  }
  get chinese(): boolean {
    return this.language.startsWith("zh");
  }

  packs(): ResourcePack[] {
    const installed = new Map(builtins.map(pack => [pack.id, pack]));
    for (const pack of this.settings.packs) installed.set(pack.id, pack);
    return [...installed.values()];
  }

  private active(language: string): ResourcePack[] {
    return this.packs()
      .filter(pack => pack.enabled && !this.settings.disabled.includes(pack.id) && matches(pack.language, language))
      .sort(
        (a, b) =>
          Number(this.settings.packs.includes(b)) - Number(this.settings.packs.includes(a)) ||
          b.priority - a.priority ||
          Number(b.language === language) - Number(a.language === language) ||
          a.id.localeCompare(b.id)
      );
  }

  private lookup(section: "terms" | "templates", id: string, language: string): string | undefined {
    const overrides = this.settings.overrides;
    const override = overrides[language]?.[section][id] ?? overrides[language.split("-")[0]]?.[section][id];
    if (override !== undefined) return override;
    const value = this.active(language).find(pack => pack[section][id] !== undefined)?.[section][id];
    if (value !== undefined) return value;
    if (language !== "en") this.missing.add(`${language}:${section}:${id}`);
    return this.active("en").find(pack => pack[section][id] !== undefined)?.[section][id] ?? builtins[0][section][id];
  }

  term(id: string, fallback = id, language = this.language): string {
    return this.lookup("terms", id, language) ?? fallback;
  }

  /** Canonical legacy codes remain stable identifiers; only their presentation is resolved here. */
  label(namespace: string, code: string): string {
    return code ? this.term(`${namespace}.${textKey(code)}`, code) : "";
  }

  /** Convert a translated editor value back to its canonical legacy code. */
  code(namespace: string, value: string): string {
    for (const [id, canonical] of Object.entries(english.terms)) {
      if (id.startsWith(`${namespace}.`) && this.term(id) === value) return canonical;
    }
    return value;
  }

  /** Names may already contain a generic suffix; retain them verbatim in CJK. */
  entityName(name: string, namespace: string, code: string): string {
    if (/\p{Script=Han}/u.test(name)) return name;
    const type = this.label(namespace, code);
    return name.endsWith(type) ? name : `${name} ${type}`;
  }

  format(id: string, values: TextValues = {}, fallback = id): string {
    const template = this.lookup("templates", id, this.language) ?? fallback;
    return template.replace(/\{([\w.-]+)\}/g, (token, name: string) => {
      const value = values[name];
      return typeof value === "object" ? this.term(value.term, value.fallback) : String(value ?? token);
    });
  }

  ref(namespace: string, code: string): { term: string; fallback: string } {
    return { term: `${namespace}.${textKey(code)}`, fallback: code };
  }

  bind<T extends object>(
    entity: T,
    field: keyof T & string,
    id: string,
    values: TextValues = {},
    fallback?: string
  ): string {
    const target = entity as T & TextEntity;
    const original = fallback ?? String(entity[field] ?? id);
    const value = Object.keys(values).length ? this.format(id, values, original) : this.term(id, original);
    const binding: TextBinding = { id, values, fallback: original, last: value };
    target.textResources ??= {};
    target.textResources[field] = binding;
    Reflect.set(entity, field, value);
    return value;
  }

  /** Only fields still equal to their last automatic text follow a language switch. */
  refresh(roots: object[]): void {
    const seen = new WeakSet<object>();
    const visit = (object: object): void => {
      if (ArrayBuffer.isView(object) || seen.has(object)) return;
      seen.add(object);
      const target = object as TextEntity;
      for (const [field, binding] of Object.entries(target.textResources ?? {})) {
        if (Reflect.get(object, field) !== binding.last) {
          delete target.textResources![field];
          continue;
        }
        binding.last = Object.keys(binding.values).length
          ? this.format(binding.id, binding.values, binding.fallback)
          : this.term(binding.id, binding.fallback);
        Reflect.set(object, field, binding.last);
      }
      for (const [field, value] of Object.entries(object)) {
        if (field !== "textResources" && value && typeof value === "object") visit(value);
      }
    };
    roots.forEach(visit);
  }

  hasTemplate(id: string): boolean {
    return (
      !!this.settings.overrides[this.language]?.templates[id] ||
      this.active(this.language).some(pack => id in pack.templates)
    );
  }

  original<T extends object>(entity: T, field: keyof T & string): string {
    return (entity as TextEntity).textResources?.[field]?.fallback ?? String(entity[field] ?? "");
  }

  resetNames(): void {
    this.used.clear();
    this.missing.clear();
  }

  reserveNames(entity: NameEntity, names: Iterable<string | undefined>): void {
    const used = this.used.get(entity) ?? new Set<string>();
    for (const name of names) if (name) used.add(name.normalize("NFC").trim());
    this.used.set(entity, used);
  }

  rule(request: NameRequest): NamingRule {
    const config = this.settings;
    return {
      ...config.naming,
      ...config.cultureRules[String(request.culture)],
      ...config.entityRules[request.entity],
      ...config.entityRules[`${request.entity}:${request.id}`],
      ...request.rule
    };
  }

  lexicons(): Lexicon[] {
    const definitions = new Map<string, Lexicon>();
    const packs = this.packs()
      .filter(pack => pack.enabled && !this.settings.disabled.includes(pack.id))
      .sort(
        (a, b) =>
          Number(this.settings.packs.includes(a)) - Number(this.settings.packs.includes(b)) ||
          a.priority - b.priority ||
          a.id.localeCompare(b.id)
      );
    for (const pack of packs) for (const base of pack.lexicons) definitions.set(base.id, base);
    return [...definitions.values()];
  }

  name(
    request: NameRequest,
    legacy?: LegacyGenerator,
    random: RandomSource = Math.random,
    history = this.used
  ): string | undefined {
    const rule = this.rule(request);
    if (!rule.lexicon && (!rule.language || rule.language === "legacy")) return undefined;
    const candidates = this.lexicons().filter(
      base =>
        base.enabled &&
        base.entities.includes(request.entity) &&
        (rule.lexicon
          ? base.id === rule.lexicon
          : matches(base.language, rule.language ?? "en") && (!rule.style || base.style === rule.style))
    );
    const used = history.get(request.entity) ?? new Set<string>();
    history.set(request.entity, used);
    while (candidates.length) {
      const base = weighted(candidates, item => item.weight, random);
      if (!base) break;
      const value = generateLexiconName(base, random, used, legacy);
      if (value) return value;
      candidates.splice(candidates.indexOf(base), 1);
    }
    this.missing.add(`name:${request.entity}:${rule.lexicon ?? rule.language}`);
    return undefined;
  }

  preview(request: NameRequest, count = 12, seed = "preview", legacy?: LegacyGenerator): string[] {
    const random = Alea(seed);
    const history = new Map<string, Set<string>>();
    return Array.from({ length: Math.min(count, 100) }, () => this.name(request, legacy, random, history) ?? "—");
  }

  install(pack: ResourcePack): void {
    const validated = resourcePackSchema.parse(pack);
    const packs = this.settings.packs.filter(item => item.id !== validated.id);
    packs.push(validated);
    this.settings.packs = packs;
  }
}

export const MapText = new TextResourceManager();
